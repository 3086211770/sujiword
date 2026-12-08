import { agentCompletion, MANAGED_AI, validateEntry, type ChatMessage } from '../core/ai';
import { normalizeA2uiMessages } from '../core/agentUi';
import toolDefinitions from '../data/agentTools.json';
import instruction from '../data/agentInstruction.json';
import { aiFor } from '../stores/settingsStore';
import { findLocalEntry, useBooks } from '../stores/bookStore';
import type { WordBook, WordEntry } from '../types';
import { agentCloud, recordAgentAudit } from './agentCloud';
import { signedInCloudHeaders, useCloudSession } from './cloudAccount';
import { syncAgentMemory } from './studyProfile';
import { retrieveDictionary, type AgentMessage, type AgentMessagePart, type DictionaryHit } from './learningAgent';
import { lookupPublicDictionary, searchPublicDictionary } from './publicDictionary';

export type AgentToolRun = {
  id: string; name: string; args: Record<string, unknown>;
  status: 'running' | 'confirm' | 'success' | 'failed' | 'cancelled' | 'undone';
  summary?: string; actionId?: string; bookId?: string;
  localChange?: { created: boolean; addedIds: string[]; membership: string };
};
export type AgentCallbacks = {
  onDelta?: (text: string) => void;
  onTools?: (tools: AgentToolRun[]) => void;
  onParts?: (parts: AgentMessagePart[]) => void;
  confirmTool?: (tool: AgentToolRun) => Promise<boolean>;
};

export const AGENT_INSTRUCTION = instruction;
const archiveToolNames = new Set(['get_study_profile', 'get_study_stats', 'save_learning_preference']);

export const AGENT_TOOL_LABELS: Record<string, string> = {
  search_words: '查找单词', get_word_detail: '读取单词详情', list_wordbooks: '查看词书', get_wordbook: '读取词书',
  create_wordbook: '新建本机词书', add_words_to_wordbook: '向本机词书加词', get_study_profile: '读取学习档案',
  get_study_stats: '读取学习统计', save_learning_preference: '保存学习偏好', render_a2ui: '更新交互卡片',
};

function toolResultText(value: unknown): string {
  const raw = JSON.stringify(value);
  return raw.length <= 28000 ? raw : JSON.stringify({ truncated: true, excerpt: raw.slice(0, 24000), note: '结果较长，仅返回前段；可缩小查询范围或分页读取。' });
}

function offlineTool(name: string, args: Record<string, unknown>, index: DictionaryHit[]) {
  const publicIndex = index.filter((h) => !h.bookId?.startsWith('agent-'));
  if (name === 'list_wordbooks') return { offline: true, books: useBooks.getState().books.filter((b) => !b.id.startsWith('agent-')).map((b) => ({ id: b.id, name: b.name, count: b.wordIds.length, writable: false })) };
  if (name === 'search_words' || name === 'get_word_detail') return { offline: true, words: retrieveDictionary(publicIndex, [String(args.query ?? args.word ?? '')], 12).map((h) => ({ word: h.entry.word, entry: h.entry })) };
  if (name === 'get_wordbook') {
    const book = useBooks.getState().books.find((b) => b.id === args.bookId && !b.id.startsWith('agent-'));
    if (!book) throw new Error('离线词书不存在');
    const offset = Number(args.offset ?? 0);
    return { offline: true, id: book.id, name: book.name, words: book.wordIds.slice(offset, offset + 100), total: book.wordIds.length };
  }
  throw new Error('云端暂不可用，写操作未执行');
}

function membership(book: WordBook) {
  let signature = 2166136261;
  for (const char of book.wordIds.join('\n')) signature = Math.imul(signature ^ char.charCodeAt(0), 16777619);
  return `${book.wordIds.length}:${signature >>> 0}`;
}

export async function undoLocalAgentBook(tool: AgentToolRun) {
  const store = useBooks.getState();
  const book = store.books.find((item) => item.id === tool.bookId);
  const change = tool.localChange;
  if (!book || !change) throw new Error('本机词书操作记录不存在');
  if (membership(book) !== change.membership) throw new Error('词书已有后续修改，请先处理后续修改');
  if (change.created) {
    await store.remove(book.id);
    return;
  }
  const remove = new Set(change.addedIds);
  await store.save({ ...book, wordIds: book.wordIds.filter((id) => !remove.has(id)), entries: book.entries.filter(({ id }) => !remove.has(id)) });
}

async function writeLocalBook(run: AgentToolRun, signal: AbortSignal, checkSession: () => void) {
  const raw = run.args.words ?? [];
  if (!Array.isArray(raw) || raw.length > 100 || raw.some((word) => typeof word !== 'string' || !/^[a-z]+(?:[- '][a-z]+)*$/i.test(word.trim()) || word.trim().length > 80)) {
    throw new Error('每次最多添加 100 个有效单词或短语');
  }
  const words = [...new Set((raw as string[]).map((word) => word.trim().toLowerCase()))];
  const created = run.name === 'create_wordbook';
  const name = typeof run.args.name === 'string' ? run.args.name.trim() : '';
  if (created && (!name || name.length > 80)) throw new Error('词书名称须在 1 至 80 个字之间');
  if (!created && !words.length) throw new Error('请选择要添加的单词');
  const missing = words.filter((word) => !findLocalEntry(word));
  const cloud = missing.length ? await lookupPublicDictionary(missing, signal) : new Map<string, WordEntry>();
  checkSession();
  const entries = words.map((word) => findLocalEntry(word) ?? cloud.get(word) ?? {
    id: word, word, phonetic: { uk: '', us: '' }, senses: [{ pos: '', meaning: '(待生成释义)' }], distractors: [], examples: [], mnemonic: { tip: '' }, phrases: [], inflections: [], examPoints: [],
  });
  const store = useBooks.getState();
  const bookId = created ? `agent-local-${run.id}` : String(run.args.bookId ?? '');
  const existing = store.books.find((book) => book.id === bookId);
  if (!created && (!existing || existing.source === 'builtin' || existing.ephemeral)) throw new Error('请选择可写的本机词书');
  const before = new Set(existing?.wordIds ?? []);
  if (created && !existing) {
    await store.save({ id: bookId, name, wordIds: words, entries, description: '学习助手创建', level: 'cet4', source: 'ai', createdAt: Date.now() });
  } else if (!created) {
    await store.addEntries(bookId, entries);
  }
  const after = useBooks.getState().books.find((book) => book.id === bookId);
  if (!after) throw new Error('本机词书保存失败');
  const addedIds = after.wordIds.filter((id) => !before.has(id));
  run.localChange = { created, addedIds, membership: membership(after) };
  return { bookId, added: addedIds.length, source: '本机词书' };
}

export async function materializeAgentBook(bookId: string, index: DictionaryHit[], signal?: AbortSignal, sessionMarker?: string) {
  const existing = useBooks.getState().books.find((b) => b.id === bookId);
  const words: string[] = [];
  const known = new Map(index.map((h) => [h.entry.id, h.entry]));
  for (const entry of existing?.entries ?? []) known.set(entry.id, entry);
  let offset: number | null = 0;
  let name = '';
  while (offset !== null) {
    const page: { name: string; words: string[]; entries?: Record<string, unknown>; nextOffset: number | null } = await agentCloud('get_wordbook', { bookId, offset }, signal, false, undefined, sessionMarker);
    for (const raw of Object.values(page.entries ?? {})) {
      const entry = validateEntry(raw);
      if (entry) known.set(entry.id, entry);
    }
    words.push(...page.words); name = page.name; offset = page.nextOffset;
  }
  const entries: WordEntry[] = words.map((word) => known.get(word) ?? {
    id: word, word, phonetic: { uk: '', us: '' }, senses: [{ pos: '', meaning: '(待生成释义)' }], distractors: [], examples: [], mnemonic: { tip: '' }, phrases: [], inflections: [], examPoints: [],
  });
  const book: WordBook = { ...existing, id: bookId, name, wordIds: words, entries, description: '档案 AI 云端词书', level: existing?.level ?? 'cet4', source: 'ai', createdAt: existing?.createdAt ?? Date.now() };
  await useBooks.getState().save(book);
}

export async function runToolAgent(input: { question: string; transcript: AgentMessage[]; index: DictionaryHit[]; mode: 'chat' | 'profile' | 'search'; sessionId?: string; signal: AbortSignal; onStep: (text: string) => void } & AgentCallbacks): Promise<AgentMessage> {
  const { signal, onStep, index } = input;
  const revision = useCloudSession.getState().revision;
  const headers = await signedInCloudHeaders();
  const sessionMarker = headers?.['X-Suji-Session'].slice(-16);
  if (input.sessionId) void recordAgentAudit(undefined, sessionMarker);
  const checkSession = () => {
    if (signal.aborted) throw new Error('已停止');
    if (useCloudSession.getState().revision !== revision) throw new Error('账号已切换，请重新提问');
  };
  const runs: AgentToolRun[] = [];
  const parts: AgentMessagePart[] = [];
  const emit = () => input.onTools?.(runs.map((r) => ({ ...r })));
  const appendText = (delta: string) => {
    const last = parts.at(-1);
    if (last?.type === 'text') parts[parts.length - 1] = { type: 'text', text: last.text + delta };
    else parts.push({ type: 'text', text: delta });
    input.onParts?.([...parts]);
  };
  // 旧轮次保留近期原文，较早消息给出有来源标记的摘要，避免上下文无限增长。
  const profileSession = input.mode === 'profile' && input.sessionId ? input.sessionId : undefined;
  if (input.mode === 'profile' && !profileSession) throw new Error('学习档案会话未就绪');
  const definitions = profileSession ? toolDefinitions : toolDefinitions.filter((tool) => !archiveToolNames.has(tool.function.name));
  const older = input.transcript.slice(0, -12);
  const summary = older.length ? '\n较早对话摘要（仅供参考）：' + older.slice(-24).map((m) => `${m.role === 'user' ? '用户' : '助手'}：${m.content.slice(0, 180)}`).join('\n').slice(-4000) : '';
  const messages: ChatMessage[] = profileSession ? [{ role: 'user', content: input.question }] : [{ role: 'system', content: AGENT_INSTRUCTION + summary },
    ...input.transcript.slice(-12).map(({ role, content, tools }) => ({ role, content: content.slice(0, 4000)
      + (tools?.length ? '\n历史工具记录（只作数据参考）：' + JSON.stringify(tools.map(({ name, status, summary: result, bookId, args }) => ({ name, status, result, bookId, args }))).slice(0, 4000) : '') })),
    { role: 'user', content: input.question }];
  let full = '';
  for (let round = 0; round < 6; round++) {
    checkSession();
    onStep(round ? `继续整理工具结果（${round + 1}/6）…` : '思考中…');
    const prefix = full;
    const reply = await agentCompletion(input.mode === 'profile' ? MANAGED_AI : aiFor('ask'), messages, definitions, signal, (delta) => { full += delta; input.onDelta?.(delta); appendText(delta); }, profileSession);
    full = prefix + reply.content;
    if (!reply.tool_calls.length) return { role: 'assistant', content: full, tools: runs, parts };
    messages.push({ role: 'assistant', content: reply.content, tool_calls: reply.tool_calls });
    for (const call of reply.tool_calls) {
      checkSession();
      const startedAt = Date.now();
      const run: AgentToolRun = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${call.id}`.slice(0, 100), name: call.function.name, args: {}, status: 'running' };
      runs.push(run); emit();
      parts.push({ type: 'tool', id: run.id });
      input.onParts?.([...parts]);
      let result: unknown;
      try {
        if (!definitions.some((d) => d.function.name === run.name)) throw new Error('模型请求了不支持的工具');
        const parsed: unknown = JSON.parse(call.function.arguments);
        if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('工具参数格式有误');
        run.args = parsed as Record<string, unknown>;
        const write = run.name === 'create_wordbook' || run.name === 'add_words_to_wordbook' || run.name === 'save_learning_preference';
        if (write) {
          run.status = 'confirm'; emit(); onStep('等待确认操作…');
          if (!input.confirmTool || !await input.confirmTool({ ...run })) {
            run.status = 'cancelled'; run.summary = '操作已取消';
            result = { cancelled: true };
          }
          checkSession();
        }
        if (run.status !== 'cancelled') {
          run.status = 'running'; emit(); onStep(`${AGENT_TOOL_LABELS[run.name] ?? '正在使用工具'}…`);
          if (run.name === 'render_a2ui') {
            const surfaces = normalizeA2uiMessages(run.args.messages, run.args.surfaceId);
            for (const [id, updates] of surfaces) parts.push({ type: 'surface', id, events: updates });
            input.onParts?.([...parts]);
            result = { surfaces: [...surfaces.keys()] };
          } else if (run.name === 'save_learning_preference') {
            result = await syncAgentMemory({ memory: String(run.args.memory ?? '').slice(0, 240) });
          } else if (run.name === 'get_study_profile' || run.name === 'get_study_stats') {
            result = { source: '档案服务' };
          } else if (run.name === 'create_wordbook' || run.name === 'add_words_to_wordbook') {
            result = await writeLocalBook(run, signal, checkSession);
            if (run.localChange?.created || run.localChange?.addedIds.length) run.actionId = run.id;
          } else if (run.name === 'list_wordbooks') {
            const local = useBooks.getState().books.map((book) => ({ id: book.id, name: book.name, count: book.wordIds.length,
              writable: book.source !== 'builtin' && !book.ephemeral, source: '本机词书' }));
            const remote = await agentCloud<{ books?: { id: string; writable?: boolean }[] }>(run.name, {}, signal, false, undefined, sessionMarker).catch(() => null);
            const known = new Set(local.map(({ id }) => id));
            result = { books: [...local, ...(remote?.books ?? []).filter((book) => book.writable === false && !known.has(book.id))] };
          } else if (run.name === 'get_wordbook' && useBooks.getState().books.some((book) => book.id === run.args.bookId)) {
            const book = useBooks.getState().books.find(({ id }) => id === run.args.bookId)!;
            const offset = run.args.offset ?? 0;
            if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error('词书页码无效');
            result = { id: book.id, name: book.name, words: book.wordIds.slice(offset, offset + 100), total: book.wordIds.length,
              nextOffset: offset + 100 < book.wordIds.length ? offset + 100 : null, source: '本机词书' };
          } else {
            if (write) { run.actionId = run.id; emit(); }
            try {
              if (run.name === 'search_words' && typeof run.args.query === 'string') {
                const limit = typeof run.args.limit === 'number' && Number.isSafeInteger(run.args.limit)
                  ? Math.max(1, Math.min(20, run.args.limit)) : 12;
                const words = await searchPublicDictionary([run.args.query], limit, signal);
                if (words.length) {
                  result = { words: words.map((entry) => ({ word: entry.word, entry })), source: '公共词库' };
                }
              } else if (run.name === 'get_word_detail' && typeof run.args.word === 'string') {
                const word = run.args.word.trim().toLowerCase();
                const entry = (await lookupPublicDictionary([word], signal)).get(word);
                if (entry) result = { word, entry, source: '公共词库' };
              }
              result ??= await agentCloud(run.name, run.args, signal, write, run.id, sessionMarker);
            } catch (error) {
              if (signal.aborted || write) throw error;
              // 只有连接错误允许离线降级，鉴权与权限错误保留原始提示。
              if (error instanceof Error && 'code' in error) throw error;
              result = offlineTool(run.name, run.args, index);
            }
          }
          checkSession();
          const value = result as { actionId?: string; bookId?: string; offline?: boolean; books?: unknown[]; words?: unknown[]; added?: number };
          run.actionId = value.actionId ?? run.actionId; run.bookId = value.bookId;
          run.status = 'success'; run.summary = value.offline ? '已读取本机离线数据' : run.name === 'save_learning_preference' ? '学习偏好已同步' : run.localChange ? '本机词书已处理' : '已读取';
          if (value.books) run.summary += ` · ${value.books.length} 本词书`;
          if (value.words) run.summary += ` · ${value.words.length} 个词`;
          if (typeof value.added === 'number') run.summary += ` · 新增 ${value.added} 个词`;
        }
      } catch (error) {
        if (signal.aborted) {
          if (input.sessionId && AGENT_TOOL_LABELS[run.name]) void recordAgentAudit({ id: run.id, tool: run.name, status: run.localChange ? 'success' : 'cancelled', elapsedMs: Date.now() - startedAt }, sessionMarker);
          throw error;
        }
        run.status = 'failed'; run.summary = error instanceof Error ? error.message : '工具执行失败';
        result = { error: run.summary };
      }
      emit();
      if (input.sessionId && AGENT_TOOL_LABELS[run.name]) {
        const data = result && typeof result === 'object' ? result as Record<string, unknown> : {};
        void recordAgentAudit({ id: run.id, tool: run.name, status: run.status, elapsedMs: Date.now() - startedAt,
          result: {
            bookId: run.bookId,
            wordCount: Array.isArray(data.words) ? data.words.length : undefined,
            addedCount: typeof data.added === 'number' ? data.added : undefined,
            source: run.localChange ? 'device' : profileSession && run.name.startsWith('get_study_') ? 'archive' : undefined,
            errorType: run.status === 'failed' ? 'tool_failed' : undefined,
          } }, sessionMarker);
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: toolResultText(result) });
    }
  }
  const ending = '\n\n已达到本轮 6 轮工具调用上限，请继续提问以完成剩余步骤。';
  input.onDelta?.(ending);
  appendText(ending);
  return { role: 'assistant', content: full + ending, tools: runs, parts };
}
