import { chatCompletion, extractJson, type ChatMessage } from '../core/ai';
import { runToolAgent, type AgentCallbacks, type AgentToolRun } from './learningAgentRuntime';
import { choiceCatalog } from '../stores/bookStore';
import { aiFor } from '../stores/settingsStore';
import type { AdaptiveTuning, WordBook, WordEntry } from '../types';
import type { StudyMemory } from './studyProfile';
import { searchPublicDictionary } from './publicDictionary';
import { reportEquivalentUsage, usageRequestId } from './equivalentUsage';

export type DictionaryHit = { entry: WordEntry; bookId?: string; bookName?: string };
export type AgentSource = { id: number; wordId: string; bookId?: string; label: string; meaning: string };
export type AgentMessagePart =
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string }
  | { type: 'surface'; id: string; events: unknown[] };
export type AgentMessage = {
  role: 'user' | 'assistant';
  content: string;
  tools?: AgentToolRun[];
  parts?: AgentMessagePart[];
  sources?: AgentSource[];
  syncedMemory?: { memory?: string; tuningNote?: string };
};

export function dictionaryIndex(books: WordBook[]) {
  const items = new Map<string, DictionaryHit>();
  for (const entry of choiceCatalog()) items.set(entry.id, { entry });
  for (const { id, name, entries } of books) {
    for (const entry of entries) items.set(entry.id, { entry, bookId: id, bookName: name });
  }
  return [...items.values()];
}

export function retrieveDictionary(index: DictionaryHit[], queries: string[], limit = 30): DictionaryHit[] {
  const terms = [...new Set(queries.map((q) => q.trim().toLowerCase()).filter(Boolean))];
  if (!terms.length) return [];
  return index.flatMap((hit) => {
    const { entry } = hit;
    const word = entry.word.toLowerCase();
    const roots = entry.mnemonic?.roots ?? [];
    const score = Math.max(...terms.map((q) => word === q ? 12
      : word.startsWith(q) ? 8
      : entry.senses.some(({ meaning }) => meaning.includes(q)) ? 6
      : roots.some((root) => root.toLowerCase().includes(q)) ? 5
      : word.includes(q) ? 4
      : entry.phrases?.some(({ en, zh }) => en.toLowerCase().includes(q) || zh.includes(q)) ? 2 : 0));
    return score ? [{ hit, score }] : [];
  }).sort((a, b) => b.score - a.score || a.hit.entry.word.localeCompare(b.hit.entry.word))
    .slice(0, limit).map(({ hit }) => hit);
}

const planning = /计划|复习|备考|练什么|学习目标|练习目标|学习记忆|档案|熟|薄弱|错词/;

export function relevantMemories(question: string, items: StudyMemory[]) {
  const words = (question.toLowerCase().match(/[a-z]+(?:[-'][a-z]+)*/g) ?? []).join(' ');
  const cues = question.match(/目标|偏好|拼写|英写汉|听写|词义|搭配|近义词|六级|四级|雅思|托福|考研|专八/g) ?? [];
  return items.flatMap((item) => {
    const match = item.word && ` ${words} `.includes(` ${item.word} `);
    const related = cues.some((cue) => item.text.includes(cue));
    const score = (match ? 6 : 0) + (related ? 3 : 0) + (item.state === 'confirmed' && planning.test(question) ? 2 : 0);
    return score ? [{ item, score }] : [];
  }).sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt).slice(0, 5)
    .map(({ item }) => ({ text: item.text, confirmed: item.state === 'confirmed', updatedAt: item.updatedAt }));
}

const SYNC_TAG_RE = /<suji_memory_sync>\s*([\s\S]*?)\s*<\/suji_memory_sync>\s*/g;

/** 从档案对话回复中提取并剥离 `<suji_memory_sync>{...}</suji_memory_sync>` 协同指令 */
export function extractAgentMemorySync(raw: string): {
  cleanContent: string;
  sync?: { memory?: string; tuning?: AdaptiveTuning };
} {
  let latestSync: { memory?: string; tuning?: AdaptiveTuning } | undefined;
  const cleanContent = raw
    .replace(SYNC_TAG_RE, (_full, inner: string) => {
      const stripped = inner.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
      try {
        const parsed = JSON.parse(stripped) as { memory?: unknown; tuning?: unknown };
        if (parsed && typeof parsed === 'object') {
          const memory = typeof parsed.memory === 'string' && parsed.memory.trim() ? parsed.memory.trim().slice(0, 240) : undefined;
          let tuning: AdaptiveTuning | undefined;
          if (parsed.tuning && typeof parsed.tuning === 'object') {
            const rawT = parsed.tuning as Record<string, unknown>;
            const nextT: AdaptiveTuning = {};
            if (typeof rawT.intervalScale === 'number' && Number.isFinite(rawT.intervalScale)) {
              nextT.intervalScale = Math.max(0.75, Math.min(1.30, Number(rawT.intervalScale.toFixed(2))));
            }
            if (typeof rawT.requeueOnWrong === 'boolean') nextT.requeueOnWrong = rawT.requeueOnWrong;
            if (rawT.pace === 'balanced' || rawT.pace === 'review-first' || rawT.pace === 'new-first') nextT.pace = rawT.pace;
            if (typeof rawT.gentleHints === 'boolean') nextT.gentleHints = rawT.gentleHints;
            if (typeof rawT.note === 'string' && rawT.note.trim()) nextT.note = rawT.note.trim().slice(0, 140);
            if (Object.keys(nextT).length > 0) tuning = nextT;
          }
          if (memory || tuning) latestSync = { memory, tuning };
        }
      } catch {
        // 忽略格式不合法的同步块，不破坏正常对话展示
      }
      return '';
    })
    .trim();
  return { cleanContent: cleanContent || '好的，我已记下你的学习偏好。', sync: latestSync };
}

export async function runLearningAgent(input: {
  question: string; transcript: AgentMessage[]; index: DictionaryHit[];
  mode: 'chat' | 'search' | 'profile'; signal: AbortSignal; onStep: (step: string) => void;
  cloudDictionary?: boolean; sessionId?: string;
} & AgentCallbacks): Promise<AgentMessage> {
  if (input.mode !== 'search') return runToolAgent(input);
  const { question, transcript, index, signal, onStep } = input;
  const config = aiFor('search');
  const messages: ChatMessage[] = transcript.slice(-6).map(({ role, content }) => ({ role, content: content.slice(0, 1400) }));
  const queries = [question, ...(question.toLowerCase().match(/[a-z]+(?:[-'][a-z]+)*/g) ?? []).slice(0, 8)];
  onStep('整理检索词…');
  try {
    const response = await chatCompletion(config, [...messages, { role: 'user', content: `请输出 JSON {"queries":[]}，给出不超过 5 个适合在词库检索的短词。问题：${question}` }],
      { task: 'tutor', usageFeature: 'ai-search', temperature: 0, timeoutMs: 16000, signal });
    const plan = extractJson<{ queries?: unknown }>(response);
    if (Array.isArray(plan.queries)) queries.push(...plan.queries.slice(0, 5).filter((q): q is string => typeof q === 'string' && q.length <= 45));
  } catch { if (signal.aborted) throw new Error('已停止'); }
  onStep('检索词库…');
  const cloud = input.cloudDictionary ? await searchPublicDictionary(queries, 8, signal) : [];
  const localHits = retrieveDictionary(index, queries, 8);
  const cloudHits: DictionaryHit[] = cloud.map((entry) => ({ entry, bookName: '公共词库' }));
  const seenIds = new Set(cloudHits.map((h) => h.entry.id));
  const hits: DictionaryHit[] = [...cloudHits, ...localHits.filter((h) => !seenIds.has(h.entry.id))].slice(0, 8);
  const sources = hits.map(({ entry, bookId, bookName }, i) => ({ id: i + 1, wordId: entry.id, bookId,
    label: `${entry.word} · ${bookName ?? '本地词库'}`, meaning: entry.senses.slice(0, 2).map((s) => s.meaning).join('；') }));
  if (!sources.length) return { role: 'assistant', content: '词库未找到匹配结果。可以换个检索词，或到档案 AI 继续讨论用法。' };
  const context = JSON.stringify({ dictionary: sources.map((source, index) => ({
    ...source, examples: hits[index].entry.examples?.slice(0, 2), phrases: hits[index].entry.phrases?.slice(0, 3),
  })) }).slice(0, 8500);
  const reservation = input.sessionId && input.cloudDictionary ? usageRequestId() : undefined;
  if (reservation) await reportEquivalentUsage('reserve', 'ai-search', reservation, sources.length, signal);
  onStep('正在组织搜索结果…');
  let content = 'AI 暂时无法总结，以下为词库检索结果。';
  try {
    content = await chatCompletion(config, [{ role: 'system', content: `检索资料：${context}` }, ...messages,
      { role: 'user', content: `根据检索结果回答，引用标注 [编号]，缺少证据请说明。${question}` }],
      { task: 'tutor', usageFeature: 'ai-search', context, signal, timeoutMs: 60000, temperature: 0.3 });
  } catch (error) {
    if (signal.aborted) {
      if (reservation) void reportEquivalentUsage('settle', 'ai-search', reservation, 0).catch(() => undefined);
      throw error;
    }
  }
  if (reservation) await reportEquivalentUsage('settle', 'ai-search', reservation, sources.length);
  return { role: 'assistant', content, sources };
}
