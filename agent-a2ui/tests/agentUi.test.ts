import { expect, it } from 'vitest';
import { MessageProcessor } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1';
import {
  applyA2uiEvents,
  CATALOG_ID,
  getPointerValue,
  normalizeA2uiMessages,
  parseAgentUi,
  resolveBoundValue,
  setPointerValue,
} from '../src/core/agentUi';

const content = (nodes: unknown[], extra: object[] = []) => '解释正文\n```a2ui\n' + [
  { version: '1.0', createSurface: { surfaceId: 'words', catalogId: CATALOG_ID } },
  { version: '1.0', updateComponents: { surfaceId: 'words', components: nodes } }, ...extra,
].map((v) => JSON.stringify(v)).join('\n') + '\n```';

it('解析官方 v1.0 消息及白名单加入词书按钮', () => {
  const result = parseAgentUi(content([
    { id: 'root', component: 'Column', children: ['title', 'add'] },
    { id: 'title', component: 'Text', text: 'literal · 逐字的' },
    { id: 'add', component: 'Button', child: 'label', action: { event: { name: 'create_wordbook', context: { name: '拆词', words: ['literal'] } } } },
    { id: 'label', component: 'Text', text: '一键加入词书' },
  ]));
  expect(result.markdown.trim()).toBe('解释正文');
  expect(result.surfaces).toHaveLength(1);
});

it('拒绝未知组件、可执行属性、环和缺失引用', () => {
  for (const nodes of [
    [{ id: 'root', component: 'WebView', url: 'javascript:alert(1)' }],
    [{ id: 'root', component: 'Text', text: 'text', onPress: 'eval' }],
    [{ id: 'root', component: 'Column', children: ['root'] }],
    [{ id: 'root', component: 'Column', children: ['missing'] }],
    [{ id: 'root', component: 'Button', child: 'label', action: { event: { name: 'run_code', context: {} } } }],
  ]) expect(parseAgentUi(content(nodes)).surfaces).toHaveLength(0);
});

it('处理数据更新并阻止原型路径写入', () => {
  const nodes = [{ id: 'root', component: 'Text', text: { '@path': '/word' } }];
  expect(parseAgentUi(content(nodes, [{ version: '1.0', updateDataModel: { surfaceId: 'words', path: '/word', value: 'literal' } }])).surfaces[0].data?.word).toBe('literal');
  expect(parseAgentUi(content(nodes, [{ version: '1.0', updateDataModel: { surfaceId: 'words', path: '/__proto__/polluted', value: true } }])).surfaces).toHaveLength(0);
  expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
});

it('自动修复 A2UI v1.0 常见格式偏差并可通过官方 MessageProcessor 正常渲染与交互', async () => {
  const normalized = normalizeA2uiMessages([
    { createSurface: { surfaceId: 'card1' } },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 'card1',
        components: [
          { id: 'root', type: 'Column', children: ['title', 'btn'] },
          { id: 'title', component: 'Text', text: { '@path': '/heading' } },
          { id: 'btn', component: 'Button', child: 'btn_txt', action: { event: { name: 'add_words', context: { words: ['aberrant'] } } } },
          { id: 'btn_txt', component: 'Text', text: '加入本机词书' },
        ],
      },
    },
    { version: '1.0', updateDataModel: { surfaceId: 'card1', path: '/heading', value: '今日重点词汇' } },
  ]);
  const events = normalized.get('card1') ?? [];
  expect(events).toHaveLength(3);

  const actions: unknown[] = [];
  const processor = new MessageProcessor([basicCatalog], (action) => { actions.push(action); }, { version: '1.0' });
  await processor.processMessagesAsync(events as Parameters<typeof processor.processMessagesAsync>[0]);
  const surface = processor.getSurfaces().get('card1');
  expect(surface).toBeDefined();
  expect(surface?.componentsModel.get('root')?.type).toBe('Column');
  expect(surface?.componentsModel.get('btn')?.properties.action).toBeTruthy();
  processor.dispose();
});

it('自动兼容 Badge、Card(children)、Button(text) 与 literalString 并被官方 basicCatalog 接收', async () => {
  const normalized = normalizeA2uiMessages([
    { createSurface: { surfaceId: 'quiz1' } },
    {
      updateComponents: {
        surfaceId: 'quiz1',
        components: [
          { id: 'root', component: 'Card', children: ['tag', 'desc', 'go'] },
          { id: 'tag', component: 'Badge', text: '高频考点' },
          { id: 'desc', component: 'Text', text: { literalString: 'aberrant 表示偏离常规的' } },
          { id: 'go', component: 'Button', text: '加入生词本', action: { event: { name: 'add_words', context: { words: ['aberrant'] } } } },
        ],
      },
    },
  ]);
  const events = normalized.get('quiz1') ?? [];
  const processor = new MessageProcessor([basicCatalog], () => undefined, { version: '1.0' });
  await processor.processMessagesAsync(events as Parameters<typeof processor.processMessagesAsync>[0]);
  const surface = processor.getSurfaces().get('quiz1');
  expect(surface).toBeDefined();
  expect(surface?.componentsModel.get('root')?.type).toBe('Card');
  expect(surface?.componentsModel.get('tag')?.type).toBe('Text');
  expect(surface?.componentsModel.get('go')?.type).toBe('Button');
  expect(typeof surface?.componentsModel.get('go')?.properties.child).toBe('string');
  processor.dispose();
});

it('支持 applyA2uiEvents 原位合并组件并维护嵌套数组与对象数据模型', () => {
  const initial = applyA2uiEvents(null, [
    { version: '1.0', createSurface: { surfaceId: 'plan' } },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 'plan',
        components: [
          { id: 'root', component: 'Column', children: ['chart', 'slider'] },
          { id: 'chart', component: 'Chart', type: 'bar', series: [{ name: '复习量', values: [{ path: '/chart/series/0/values/0' }, 25] }] },
          { id: 'slider', component: 'Slider', label: '今日目标', min: 10, max: 100, value: { path: '/chart/series/0/values/0' } },
        ],
      },
    },
    { version: '1.0', updateDataModel: { surfaceId: 'plan', path: '/chart/series/0/values/0', value: 40 } },
  ]);
  expect(initial).not.toBeNull();
  expect(initial?.id).toBe('plan');
  expect(getPointerValue(initial!.data, '/chart/series/0/values/0')).toBe(40);
  expect(resolveBoundValue(initial!.components.chart.series, initial!.data)).toEqual([
    { name: '复习量', values: [40, 25] },
  ]);

  const updated = applyA2uiEvents(initial, [
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 'plan',
        components: [
          { id: 'root', component: 'Column', children: ['chart', 'slider', 'next'] },
          { id: 'next', component: 'Suggestions', items: [{ label: '继续出题', prompt: '再来 3 题' }] },
        ],
      },
    },
    { version: '1.0', updateDataModel: { surfaceId: 'plan', path: '/chart/series/0/values/0', value: 75 } },
  ]);
  expect(updated?.components.slider).toBeDefined();
  expect(updated?.components.next.component).toBe('Suggestions');
  expect(getPointerValue(updated!.data, '/chart/series/0/values/0')).toBe(75);
});

it('setPointerValue 保持不可变联动更新并拦截原型链路径写入', () => {
  const original = { chart: { series: [{ values: [15, 30] }] } };
  const next = setPointerValue(original, '/chart/series/0/values/0', 80);
  expect(getPointerValue(original, '/chart/series/0/values/0')).toBe(15);
  expect(getPointerValue(next, '/chart/series/0/values/0')).toBe(80);
  expect(getPointerValue(next, '/chart/series/0/values/1')).toBe(30);

  const polluted = setPointerValue(original, '/__proto__/polluted', true);
  expect(polluted).toBe(original);
  expect(getPointerValue(original, '/__proto__/polluted')).toBeUndefined();
  expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
});

it('normalizeA2uiMessages 自动补齐 createSurface、兼容多协议版本并保留 Eta 扩展组件', () => {
  const normalized = normalizeA2uiMessages([
    {
      version: 'v0.9',
      updateComponents: {
        components: [
          { id: 'root', component: 'Column', children: ['m', 'p', 'c', 's', 'cp', 'cb', 'sg', 'tb'] },
          { id: 'm', component: 'Metric', label: '今日词数', value: '42', delta: '+8', trend: 'up' },
          { id: 'p', component: 'Progress', label: '掌握率', value: 0.72 },
          { id: 'c', component: 'Chart', type: 'line', labels: ['Mon', 'Tue'], series: [{ name: '词数', values: [12, 24] }] },
          { id: 's', component: 'Slider', label: '目标', min: 10, max: 100, step: 5, value: { path: '/goal' } },
          { id: 'cp', component: 'ChoicePicker', options: [{ label: '拼写', value: 'spell' }], value: { path: '/mode' } },
          { id: 'cb', component: 'CheckBox', label: '自动发音', value: { path: '/tts' } },
          { id: 'sg', component: 'Suggestions', items: [{ label: '测验', prompt: '出 3 题' }] },
          { id: 'tb', component: 'Tabs', tabItems: [{ title: '例句', child: 'm' }] },
        ],
      },
    },
    { version: 'v1.0', updateDataModel: { path: '/goal', value: 50 } },
  ]);
  const [surfaceId, events] = [...normalized.entries()][0];
  expect(surfaceId).toBe('surface_1');
  expect(events).toHaveLength(3);
  expect((events[0] as { version: string; createSurface: { surfaceId: string } }).createSurface.surfaceId).toBe('surface_1');
  const state = applyA2uiEvents(null, events);
  expect(state?.components.c.component).toBe('Chart');
  expect(state?.components.s.component).toBe('Slider');
  expect(state?.components.p.component).toBe('Progress');
  expect(state?.components.m.component).toBe('Metric');
  expect(state?.components.cp.component).toBe('ChoicePicker');
  expect(state?.components.cb.component).toBe('CheckBox');
  expect(state?.components.sg.component).toBe('Suggestions');
  expect(state?.components.tb.component).toBe('Tabs');
  expect(getPointerValue(state!.data, '/goal')).toBe(50);
});
