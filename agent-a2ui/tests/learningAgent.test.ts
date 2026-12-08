import { beforeEach, expect, it, vi } from 'vitest';
import { extractAgentMemorySync, relevantMemories, retrieveDictionary, runLearningAgent } from '../src/services/learningAgent';
import { undoLocalAgentBook } from '../src/services/learningAgentRuntime';
import type { StudyMemory } from '../src/services/studyProfile';
import type { WordBook, WordEntry } from '../src/types';

const mocks = vi.hoisted(() => ({
  complete: vi.fn(), agent: vi.fn(), cloud: vi.fn(), profile: vi.fn(), memories: vi.fn(), syncAgent: vi.fn(),
  searchPublic: vi.fn(),
  books: new Map<string, WordBook>(), localEntries: new Map<string, WordEntry>(),
}));
vi.mock('../src/core/ai', () => ({ chatCompletion: mocks.complete, agentCompletion: mocks.agent, extractJson: JSON.parse, MANAGED_AI: { provider: 'managed' } }));
vi.mock('../src/services/agentCloud', () => ({ agentCloud: mocks.cloud, recordAgentAudit: vi.fn() }));
vi.mock('../src/services/cloudAccount', () => ({ signedInCloudHeaders: async () => null, useCloudSession: { getState: () => ({ revision: 0 }) } }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.books.clear();
  mocks.localEntries.clear();
  mocks.searchPublic.mockResolvedValue([]);
});
vi.mock('../src/core/answerHistory', () => ({ wordAnswerHistory: vi.fn() }));
vi.mock('../src/services/studyIndex', () => ({ refreshStudyIndex: vi.fn() }));
vi.mock('../src/services/studyProfile', () => ({
  studyProfile: mocks.profile,
  studyMemories: mocks.memories,
  syncAgentMemory: mocks.syncAgent,
}));
vi.mock('../src/services/publicDictionary', () => ({
  searchPublicDictionary: mocks.searchPublic,
  lookupPublicDictionary: async () => new Map(),
}));
vi.mock('../src/stores/bookStore', () => ({
  choiceCatalog: vi.fn(), findLocalEntry: (word: string) => mocks.localEntries.get(word),
  useBooks: { getState: () => ({
    books: [...mocks.books.values()],
    save: async (book: WordBook) => { mocks.books.set(book.id, book); },
    addEntries: async (id: string, entries: WordEntry[]) => {
      const book = mocks.books.get(id)!;
      const added = entries.filter((item) => !book.wordIds.includes(item.id));
      mocks.books.set(id, { ...book, entries: [...book.entries, ...added], wordIds: [...book.wordIds, ...added.map(({ id }) => id)] });
    },
    remove: async (id: string) => { mocks.books.delete(id); },
  }) },
}));
vi.mock('../src/stores/progressStore', () => ({ useProgress: {} }));
vi.mock('../src/stores/settingsStore', () => ({ aiFor: vi.fn(), dailyNewQuota: () => 20, useSettings: {} }));

const entry = (id: string, meaning: string): WordEntry => ({ id, word: id, senses: [{ pos: 'v.', meaning }],
  phonetic: { uk: '', us: '' }, phrases: [], distractors: [], examPoints: [], inflections: [], examples: [], mnemonic: { tip: '' } });
const index = [{ entry: entry('unwrap', '打开包裹') }, { entry: entry('wrap', '包裹') }];

it('优先返回完全匹配，再返回具有关联释义的词条', () => {
  expect(retrieveDictionary(index, ['wrap', '包裹']).map(({ entry }) => entry.word)).toEqual(['wrap', 'unwrap']);
});

it('AI 检索只使用词库工具，返回可跳转的真实来源', async () => {
  mocks.complete.mockResolvedValueOnce('{"tools":["profile"],"queries":["包裹"]}')
    .mockResolvedValueOnce('wrap 可以表示包裹 [1]');
  const reply = await runLearningAgent({ question: 'wrap', transcript: [], index, mode: 'search',
    signal: new AbortController().signal, onStep: vi.fn() });
  expect(reply.sources?.[0]).toMatchObject({ id: 1, wordId: 'wrap' });
  expect(mocks.profile).not.toHaveBeenCalled();
  expect(mocks.complete.mock.calls[1][2].context).toContain('包裹');
});

it('学习记忆只选相关的观察和明确确认的备考偏好', () => {
  const memory = (word: string | null, text: string, state: StudyMemory['state']): StudyMemory => ({
    id: word ?? 'goal', word, text, state, evidence: [], updatedAt: 0,
  });
  const items = [memory('effect', '需要巩固 effect', 'inferred'), memory('affect', '需要巩固 affect', 'inferred'),
    memory(null, '准备六级，想多练拼写', 'confirmed')];
  expect(relevantMemories('今天怎么复习 affect？', items).map((item) => item.text))
    .toEqual(['需要巩固 affect', '准备六级，想多练拼写']);
  expect(relevantMemories('北京天气', items)).toEqual([]);
});

const options = () => ({ question: '解释 literal translate', transcript: [], index, mode: 'chat' as const,
  signal: new AbortController().signal, onStep: vi.fn() });
const call = (name: string, args: object = {}) => ({ id: 'call_1', type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });

it('普通问 AI 不暴露档案工具，档案模式由托管模型读取服务端上下文', async () => {
  mocks.agent.mockResolvedValue({ content: '好的。', tool_calls: [] });
  await runLearningAgent(options());
  expect(mocks.agent.mock.calls[0][2].map((tool: { function: { name: string } }) => tool.function.name))
    .not.toContain('get_study_profile');
  await runLearningAgent({ ...options(), mode: 'profile', sessionId: 'study-session',
    transcript: [{ role: 'user', content: '需要服务端读取的私有历史' }] });
  expect(mocks.agent.mock.calls[1][0]).toMatchObject({ provider: 'managed' });
  expect(mocks.agent.mock.calls[1][1]).toEqual([{ role: 'user', content: options().question }]);
  expect(mocks.agent.mock.calls[1][5]).toBe('study-session');
});

it('一般语言问题无需先查询词表，流式输出可直接回答', async () => {
  mocks.agent.mockImplementationOnce(async (_cfg, _messages, _tools, _signal, onDelta) => {
    onDelta('literal 指逐字的。'); return { content: 'literal 指逐字的。', tool_calls: [] };
  });
  const delta = vi.fn();
  const reply = await runLearningAgent({ ...options(), onDelta: delta });
  expect(reply.content).toContain('literal');
  expect(delta).toHaveBeenCalledWith('literal 指逐字的。');
  expect(mocks.cloud).not.toHaveBeenCalled();
  expect(mocks.profile).not.toHaveBeenCalled();
});

it('继续对话时保留历史词书操作及词书标识', async () => {
  mocks.agent.mockResolvedValueOnce({ content: '可以继续。', tool_calls: [] });
  await runLearningAgent({ ...options(), transcript: [{ role: 'assistant', content: '已创建词书。', tools: [
    { id: 'operation-1', name: 'create_wordbook', args: { name: '拆词' }, status: 'success', bookId: 'agent-book-1' },
  ] }] });
  expect(mocks.agent.mock.calls[0][1][1].content).toContain('agent-book-1');
  expect(mocks.agent.mock.calls[0][1][1].content).toContain('success');
});

it('模型按需读取云端工具后，将工具结果作为 tool 消息回传', async () => {
  mocks.agent.mockResolvedValueOnce({ content: '', tool_calls: [call('search_words', { query: 'literal' })] })
    .mockResolvedValueOnce({ content: 'literal 可以表示逐字的。', tool_calls: [] });
  mocks.cloud.mockResolvedValueOnce({ words: [{ word: 'literal' }] });
  const reply = await runLearningAgent(options());
  expect(reply.tools?.[0].status).toBe('success');
  expect(mocks.agent.mock.calls[1][1]).toContainEqual({ role: 'tool', tool_call_id: 'call_1', content: '{"words":[{"word":"literal"}]}' });
});

it('访客 Agent 也优先查询公共词库', async () => {
  mocks.searchPublic.mockResolvedValueOnce([entry('aberrant', '异常的')]);
  mocks.agent.mockResolvedValueOnce({ content: '', tool_calls: [call('search_words', { query: 'aberrant', limit: 4 })] })
    .mockResolvedValueOnce({ content: 'aberrant 表示异常的。', tool_calls: [] });

  const reply = await runLearningAgent(options());
  expect(reply.tools?.[0].status).toBe('success');
  expect(mocks.searchPublic).toHaveBeenCalledWith(['aberrant'], 4, expect.any(AbortSignal));
  expect(mocks.cloud).not.toHaveBeenCalled();
  expect(mocks.agent.mock.calls[1][1].at(-1).content).toContain('异常的');
});

it('用户拒绝写操作时不发送云端修改', async () => {
  mocks.agent.mockResolvedValueOnce({ content: '', tool_calls: [call('create_wordbook', { name: '短语拆词', words: ['literal', 'translate'] })] })
    .mockResolvedValueOnce({ content: '已取消。', tool_calls: [] });
  const confirm = vi.fn().mockResolvedValue(false);
  const reply = await runLearningAgent({ ...options(), confirmTool: confirm });
  expect(confirm).toHaveBeenCalledOnce();
  expect(mocks.cloud).not.toHaveBeenCalled();
  expect(reply.tools?.[0].status).toBe('cancelled');
});

it('确认后创建并追加本机词书，先撤销追加再撤销创建', async () => {
  mocks.localEntries.set('literal', entry('literal', '逐字的'));
  mocks.localEntries.set('translate', entry('translate', '翻译'));
  mocks.agent.mockResolvedValueOnce({ content: '', tool_calls: [call('create_wordbook', { name: '练习词书', words: ['literal'] })] })
    .mockResolvedValueOnce({ content: '已创建。', tool_calls: [] });
  const confirmTool = vi.fn().mockResolvedValue(true);
  const created = (await runLearningAgent({ ...options(), confirmTool })).tools![0];
  const id = created.bookId!;
  expect(created.status).toBe('success');
  expect(mocks.books.get(id)?.wordIds).toEqual(['literal']);
  mocks.agent.mockResolvedValueOnce({ content: '', tool_calls: [call('add_words_to_wordbook', { bookId: id, words: ['literal', 'translate'] })] })
    .mockResolvedValueOnce({ content: '已添加。', tool_calls: [] });
  const appended = (await runLearningAgent({ ...options(), confirmTool })).tools![0];
  expect(mocks.books.get(id)?.wordIds).toEqual(['literal', 'translate']);
  await expect(undoLocalAgentBook(created)).rejects.toThrow('后续修改');
  await undoLocalAgentBook(appended);
  await undoLocalAgentBook(created);
  expect(mocks.books.has(id)).toBe(false);
  expect(mocks.cloud).not.toHaveBeenCalled();
});

it('确认等待期间停止会中断流程，不执行后续写操作', async () => {
  const controller = new AbortController();
  mocks.agent.mockResolvedValueOnce({ content: '', tool_calls: [call('create_wordbook', { name: '词书' })] });
  await expect(runLearningAgent({ ...options(), signal: controller.signal, confirmTool: async () => { controller.abort(); return true; } })).rejects.toThrow();
  expect(mocks.cloud).not.toHaveBeenCalled();
});

it('持续调用工具达到六轮上限后终止', async () => {
  mocks.agent.mockResolvedValue({ content: '', tool_calls: [call('list_wordbooks')] });
  mocks.cloud.mockResolvedValue({ books: [] });
  const reply = await runLearningAgent(options());
  expect(mocks.agent).toHaveBeenCalledTimes(6);
  expect(reply.content).toContain('6 轮工具调用上限');
  expect(new Set(reply.tools?.map((t) => t.id)).size).toBe(6);
});

it('旧版同步标签仍可安全解析并钳制间隔范围', () => {
  const parsed = extractAgentMemorySync('已记下。<suji_memory_sync>{"memory":"不喜欢重复重考","tuning":{"intervalScale":99,"requeueOnWrong":false}}</suji_memory_sync>');
  expect(parsed.cleanContent).toBe('已记下。');
  expect(parsed.sync?.tuning?.intervalScale).toBe(1.3);
});
