import { beforeEach, expect, it, vi } from 'vitest';
import { fetch } from 'expo/fetch';
import { agentCompletion } from '../src/core/ai';

vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));
vi.mock('expo-file-system/legacy', () => ({}));
vi.mock('../src/services/cloudAccount', () => ({ MANAGED_AI_URL: 'https://test.invalid' }));
const config = { provider: 'custom', baseUrl: 'https://test.invalid/v1', apiKey: 'test', model: 'model', visionModel: '' };
const frame = (delta: object, finish_reason: string | null = null) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n';
const response = (raw: string, width = 7) => {
  const bytes = new TextEncoder().encode(raw);
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += width) controller.enqueue(bytes.slice(i, i + width));
    controller.close();
  } })) as unknown as Awaited<ReturnType<typeof fetch>>;
};
beforeEach(() => vi.resetAllMocks());

it('跨字节分片保留中文并重组 function calling 参数', async () => {
  const raw = frame({ content: '正在查词。' })
    + frame({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'search_words', arguments: '{"query":' } }] })
    + frame({ tool_calls: [{ index: 0, function: { arguments: '"literal"}' } }] }, 'tool_calls') + 'data: [DONE]\n\n';
  vi.mocked(fetch).mockResolvedValueOnce(response(raw, 1));
  const delta = vi.fn();
  const result = await agentCompletion(config, [{ role: 'user', content: '解释 literal' }], [], new AbortController().signal, delta);
  expect(result.content).toBe('正在查词。');
  expect(delta).toHaveBeenCalledWith('正在查词。');
  expect(result.tool_calls[0]).toMatchObject({ id: 'call_1', function: { name: 'search_words', arguments: '{"query":"literal"}' } });
});

it('断流或达到输出上限时不执行半截工具参数', async () => {
  for (const raw of [frame({ tool_calls: [{ index: 0, id: 'call_1', function: { name: 'create_wordbook', arguments: '{' } }] }), frame({ content: '未完成' }, 'length')]) {
    vi.mocked(fetch).mockResolvedValueOnce(response(raw));
    await expect(agentCompletion(config, [{ role: 'user', content: '建词书' }], [], new AbortController().signal, vi.fn())).rejects.toThrow();
  }
});

it('拒绝空的成功流，避免展示空白消息', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(response('data: [DONE]\n\n'));
  await expect(agentCompletion(config, [{ role: 'user', content: '解释' }], [], new AbortController().signal, vi.fn())).rejects.toThrow('内容为空');
});
