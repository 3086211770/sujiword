/** A2UI v1.0 协议归一化、状态归约与纯逻辑 JSON Pointer 数据绑定引擎。 */
export type AgentUiNode = {
  id: string;
  component: 'Text' | 'Column' | 'Row' | 'Button';
  text?: string | { '@path': string };
  children?: string[];
  child?: string;
  action?: { event: { name: 'create_wordbook' | 'add_words_to_wordbook'; context: Record<string, unknown> } };
};

export type AgentSurface = { id: string; nodes: AgentUiNode[]; data?: Record<string, unknown> };

export type A2uiSurfaceState = {
  id: string;
  catalogId?: string;
  components: Record<string, Record<string, unknown>>;
  data: Record<string, unknown>;
  deleted?: boolean;
};

export const CATALOG_ID = 'urn:suji:learning:v1';
const A2UI_BASIC_CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const MAX_MESSAGES = 40;
const MAX_MESSAGES_CHARS = 256 * 1024;
const MAX_COMPONENTS = 200;
const FORBIDDEN_POINTER_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parsePointerSegments(path: string): string[] | null {
  if (!path || path === '/') return [];
  if (!path.startsWith('/')) return null;
  const parts = path.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (parts.length > 16 || parts.some((p) => FORBIDDEN_POINTER_KEYS.has(p))) return null;
  return parts;
}

/** 提取组件属性中的数据绑定路径（支持 `{ path }` 与 `{ '@path' }`）。 */
export function extractBoundPath(prop: unknown): string | null {
  if (!isPlainRecord(prop)) return null;
  if (typeof prop.path === 'string' && prop.path.startsWith('/')) return prop.path;
  if (typeof prop['@path'] === 'string' && prop['@path'].startsWith('/')) return prop['@path'];
  return null;
}

/** 按 JSON Pointer 从数据模型读取值，支持对象键与非负整数数组下标，并拦截原型链键。 */
export function getPointerValue(data: Record<string, unknown>, path: string): unknown {
  const parts = parsePointerSegments(path);
  if (!parts) return undefined;
  if (!parts.length) return data;
  let current: unknown = data;
  for (const part of parts) {
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX_RE.test(part)) return undefined;
      const index = Number(part);
      if (index >= current.length) return undefined;
      current = current[index];
    } else if (isPlainRecord(current)) {
      if (!Object.hasOwn(current, part)) return undefined;
      current = current[part];
    } else {
      return undefined;
    }
  }
  return current;
}

function setAtSegments(current: unknown, parts: string[], depth: number, value: unknown): unknown {
  if (depth >= parts.length) return value;
  const seg = parts[depth];
  const nextIsIndex = depth + 1 < parts.length && ARRAY_INDEX_RE.test(parts[depth + 1]);

  if (Array.isArray(current) && ARRAY_INDEX_RE.test(seg)) {
    const idx = Number(seg);
    if (idx > 1000) return current;
    const copy = [...current];
    const existing = idx < copy.length ? copy[idx] : undefined;
    const childSeed = existing !== undefined ? existing : nextIsIndex ? [] : {};
    copy[idx] = setAtSegments(childSeed, parts, depth + 1, value);
    return copy;
  }

  if (!Array.isArray(current) && !isPlainRecord(current) && ARRAY_INDEX_RE.test(seg)) {
    const idx = Number(seg);
    if (idx <= 1000) {
      const copy: unknown[] = [];
      copy[idx] = setAtSegments(nextIsIndex ? [] : {}, parts, depth + 1, value);
      return copy;
    }
  }

  const record = isPlainRecord(current) ? { ...current } : {};
  const existing = Object.hasOwn(record, seg) ? record[seg] : undefined;
  const childSeed = existing !== undefined ? existing : nextIsIndex ? [] : {};
  record[seg] = setAtSegments(childSeed, parts, depth + 1, value);
  return record;
}

/** 按 JSON Pointer 不可变写入数据模型，自动补建中间容器并阻止原型污染。 */
export function setPointerValue(data: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  if (!path || path === '/') {
    return isPlainRecord(value) ? { ...value } : data;
  }
  const parts = parsePointerSegments(path);
  if (!parts || !parts.length) return data;
  const updated = setAtSegments(data, parts, 0, value);
  return isPlainRecord(updated) ? updated : data;
}

/** 递归解析绑定对象、字面量包装或嵌套容器中的动态值。 */
export function resolveBoundValue(prop: unknown, data: Record<string, unknown>): unknown {
  if (Array.isArray(prop)) {
    return prop.map((item) => resolveBoundValue(item, data));
  }
  if (!isPlainRecord(prop)) return prop;
  const boundPath = extractBoundPath(prop);
  if (boundPath) return getPointerValue(data, boundPath);
  if ('literalString' in prop && typeof prop.literalString === 'string' && Object.keys(prop).length === 1) {
    return prop.literalString;
  }
  if ('literalNumber' in prop && typeof prop.literalNumber === 'number' && Object.keys(prop).length === 1) {
    return prop.literalNumber;
  }
  if ('literalBoolean' in prop && typeof prop.literalBoolean === 'boolean' && Object.keys(prop).length === 1) {
    return prop.literalBoolean;
  }
  const resolved: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(prop)) {
    resolved[k] = resolveBoundValue(v, data);
  }
  return resolved;
}

/** 将一批标准化或原始 A2UI 事件归约到目标 surface 状态，支持原地更新与数据绑定。 */
export function applyA2uiEvents(initial: A2uiSurfaceState | null, events: unknown[]): A2uiSurfaceState | null {
  let state = initial;
  for (const raw of events) {
    if (!isPlainRecord(raw)) continue;
    if (isPlainRecord(raw.createSurface)) {
      const create = raw.createSurface;
      const id = typeof create.surfaceId === 'string' && create.surfaceId ? create.surfaceId : (state?.id ?? 'surface');
      const catalogId = typeof create.catalogId === 'string' ? create.catalogId : state?.catalogId;
      const initialData = isPlainRecord(create.dataModel) ? { ...create.dataModel } : (state?.data ?? {});
      state = {
        id,
        catalogId,
        components: state?.id === id ? { ...state.components } : {},
        data: initialData,
        deleted: false,
      };
      continue;
    }
    if (isPlainRecord(raw.deleteSurface)) {
      if (state) state = { ...state, deleted: true };
      continue;
    }
    if (isPlainRecord(raw.updateComponents)) {
      const body = raw.updateComponents;
      const id = typeof body.surfaceId === 'string' && body.surfaceId ? body.surfaceId : (state?.id ?? 'surface');
      const base: A2uiSurfaceState = state ?? { id, components: {}, data: {} };
      const components = { ...base.components };
      if (Array.isArray(body.components)) {
        for (const item of body.components) {
          if (!isPlainRecord(item) || typeof item.id !== 'string' || !item.id) continue;
          const prev = components[item.id];
          components[item.id] = prev ? { ...prev, ...item } : { ...item };
        }
      }
      state = { ...base, id, components, deleted: false };
      continue;
    }
    if (isPlainRecord(raw.updateDataModel)) {
      const body = raw.updateDataModel;
      const id = typeof body.surfaceId === 'string' && body.surfaceId ? body.surfaceId : (state?.id ?? 'surface');
      const base: A2uiSurfaceState = state ?? { id, components: {}, data: {} };
      const path = typeof body.path === 'string' ? body.path : '/';
      const value = 'value' in body ? body.value : body.contents;
      const nextData = setPointerValue(base.data, path, value);
      state = { ...base, id, data: nextData, deleted: false };
    }
  }
  return state;
}

function normalizeComponentValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeComponentValue);
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if ('@path' in record && Object.keys(record).length === 1) return { path: record['@path'] };
  if ('literalString' in record && typeof record.literalString === 'string' && Object.keys(record).length === 1) {
    return record.literalString;
  }
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) next[k] = normalizeComponentValue(v);
  if (typeof next.component !== 'string' && typeof next.type === 'string') {
    next.component = next.type;
    delete next.type;
  }
  return next;
}

function normalizeComponentList(rawComponents: unknown[]): unknown[] {
  const result: Record<string, unknown>[] = [];
  const usedIds = new Set<string>();
  for (const item of rawComponents) {
    if (item && typeof item === 'object' && !Array.isArray(item) && typeof (item as Record<string, unknown>).id === 'string') {
      usedIds.add((item as Record<string, unknown>).id as string);
    }
  }
  const uniqueId = (base: string) => {
    let candidate = base.replace(/[^A-Za-z0-9_]/g, '_');
    if (!/^[A-Za-z_]/.test(candidate)) candidate = `c_${candidate}`;
    let i = 1;
    let id = candidate;
    while (usedIds.has(id)) {
      id = `${candidate}_${i++}`;
    }
    usedIds.add(id);
    return id;
  };

  for (const raw of rawComponents) {
    const normalized = normalizeComponentValue(raw);
    if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
      continue;
    }
    const comp = { ...(normalized as Record<string, unknown>) };
    const kind = typeof comp.component === 'string' ? comp.component : '';
    const compId = typeof comp.id === 'string' ? comp.id : uniqueId('node');
    comp.id = compId;

    // 常见非标准别名兼容：Badge/Heading/Label/Paragraph 转为标准 Text
    if (kind === 'Badge' || kind === 'Heading' || kind === 'Label' || kind === 'Paragraph') {
      const label = comp.text ?? comp.label ?? comp.value ?? '';
      comp.component = 'Text';
      comp.text = typeof label === 'string' && kind === 'Badge' ? `**${label}**` : label;
      delete comp.label;
      delete comp.value;
      delete comp.variant;
    }

    // Button 若模型直接写了 text/label 而未拆出 child，自动补齐 Text 子组件
    if (comp.component === 'Button' && typeof comp.child !== 'string') {
      const inlineText = comp.text ?? comp.label;
      if (inlineText !== undefined) {
        const textId = uniqueId(`${compId}_txt`);
        comp.child = textId;
        delete comp.text;
        delete comp.label;
        result.push({ id: textId, component: 'Text', text: inlineText });
      }
    }

    // Card 在 basicCatalog 中仅支持单 child，若模型传了 children 数组则自动包一层 Column
    if (comp.component === 'Card' && typeof comp.child !== 'string' && Array.isArray(comp.children)) {
      const colId = uniqueId(`${compId}_col`);
      const kids = comp.children;
      delete comp.children;
      comp.child = colId;
      result.push({ id: colId, component: 'Column', children: kids });
    }

    result.push(comp);
  }
  return result;
}

export function normalizeA2uiMessages(rawEvents: unknown, fallbackSurfaceId?: unknown) {
  if (!Array.isArray(rawEvents) || !rawEvents.length || rawEvents.length > MAX_MESSAGES || JSON.stringify(rawEvents).length > MAX_MESSAGES_CHARS) {
    throw new Error('卡片消息格式无效');
  }
  const surfaces = new Map<string, unknown[]>();
  const createdSurfaces = new Set<string>();
  const fallbackId = typeof fallbackSurfaceId === 'string' && fallbackSurfaceId.trim() ? fallbackSurfaceId.trim() : undefined;
  let componentTotal = 0;

  for (const item of rawEvents) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('卡片协议版本无效');
    const event = { ...(item as Record<string, unknown>) };
    if (event.version === undefined || event.version === 'v1.0' || event.version === 'v0.9' || event.version === 'v0.9.1') {
      event.version = '1.0';
    }
    if (event.version !== '1.0') throw new Error('卡片协议版本无效');
    const kind = Object.keys(event).find((key) => key !== 'version') ?? '';
    const rpc = kind === 'callRendererFunction' || kind === 'agentFunctionResponse';
    const payload = event[kind] && typeof event[kind] === 'object' && !Array.isArray(event[kind])
      ? { ...(event[kind] as Record<string, unknown>) } : null;

    let id: unknown = payload?.surfaceId ?? fallbackId;
    if ((kind === 'updateComponents' || kind === 'updateDataModel' || kind === 'deleteSurface') && (typeof id !== 'string' || !id) && surfaces.size === 1) {
      id = [...surfaces.keys()][0];
    }
    if ((kind === 'createSurface' || kind === 'updateComponents') && (typeof id !== 'string' || !id)) {
      id = `surface_${surfaces.size + 1}`;
    }

    if ((!rpc && !['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'].includes(kind))
        || typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) throw new Error('卡片操作无效');

    const pending = surfaces.get(id) ?? [];
    if (kind === 'createSurface') {
      createdSurfaces.add(id);
    } else if (kind === 'updateComponents' && !createdSurfaces.has(id) && !fallbackId) {
      // 模型省略 createSurface 直接发 updateComponents 时自动补齐，对齐 Eta 容错策略
      pending.push({ version: '1.0', createSurface: { surfaceId: id, catalogId: A2UI_BASIC_CATALOG } });
      createdSurfaces.add(id);
    }

    if (payload) {
      if (typeof payload.surfaceId !== 'string' || !payload.surfaceId) payload.surfaceId = id;
      if (kind === 'createSurface' && !payload.catalogId) payload.catalogId = A2UI_BASIC_CATALOG;
      if (kind === 'updateComponents' && Array.isArray(payload.components)) {
        const normalizedComponents = normalizeComponentList(payload.components);
        componentTotal += normalizedComponents.length;
        if (componentTotal > MAX_COMPONENTS) throw new Error('卡片组件数量超限');
        payload.components = normalizedComponents;
      }
      event[kind] = payload;
    }
    const normalized = { version: '1.0', [kind]: event[kind] };
    pending.push(normalized);
    surfaces.set(id, pending);
  }
  return surfaces;
}

export function parseAgentUi(content: string): { markdown: string; surfaces: AgentSurface[] } {
  const surfaces = new Map<string, AgentSurface>();
  const markdown = content.replace(/```a2ui\s*\n([\s\S]*?)(?:```|$)/g, (_block, body: string) => {
    if (body.length > 32000 || !body.trim()) return '';
    try {
      for (const line of body.trim().split('\n').filter((s) => s.trim())) {
        const msg = JSON.parse(line) as Record<string, unknown>;
        if (msg.version !== '1.0' || Object.keys(msg).length !== 2) throw new Error('协议版本无效');
        const kind = Object.keys(msg).find((key) => key !== 'version')!;
        const value = msg[kind] as { surfaceId: string; catalogId?: string; components?: AgentUiNode[]; theme?: unknown; dataModel?: Record<string, unknown>; path?: string; value?: unknown };
        if (!value || typeof value.surfaceId !== 'string' || !/^[A-Za-z_][\w-]{0,79}$/.test(value.surfaceId)) throw new Error('界面标识无效');
        if (kind === 'createSurface') {
          if (value.catalogId !== CATALOG_ID || value.theme !== undefined || surfaces.has(value.surfaceId) || surfaces.size >= 4) throw new Error('目录无效');
          surfaces.set(value.surfaceId, { id: value.surfaceId, nodes: [], data: value.dataModel });
        } else if (kind === 'deleteSurface') { surfaces.delete(value.surfaceId); continue; }
        else if (kind !== 'updateComponents' && kind !== 'updateDataModel') throw new Error('暂不支持此消息');
        const surface = surfaces.get(value.surfaceId);
        if (!surface) throw new Error('界面尚未创建');
        if (kind === 'updateDataModel') {
          if (!value.path || value.path === '/') {
            if (!value.value || typeof value.value !== 'object' || Array.isArray(value.value)) throw new Error('数据模型无效');
            surface.data = value.value as Record<string, unknown>;
          } else {
            const parts = value.path.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
            if (!value.path.startsWith('/') || parts.length > 8 || parts.some((p) => ['__proto__', 'prototype', 'constructor'].includes(p))) throw new Error('数据路径无效');
            let target = surface.data ??= {};
            for (const part of parts.slice(0, -1)) {
              if (!Object.hasOwn(target, part) || !target[part] || typeof target[part] !== 'object' || Array.isArray(target[part])) target[part] = {};
              target = target[part] as Record<string, unknown>;
            }
            target[parts[parts.length - 1]] = value.value;
          }
        }
        if (value.components) {
          if (!Array.isArray(value.components) || value.components.length > 60) throw new Error('组件过多');
          for (const node of value.components) {
            if (!node || !/^[A-Za-z_][\w-]{0,79}$/.test(node.id) || !['Text', 'Column', 'Row', 'Button'].includes(node.component)) throw new Error('组件不受支持');
            const allowed = ['id', 'component', ...(node.component === 'Text' ? ['text'] : node.component === 'Button' ? ['child', 'action'] : ['children'])];
            if (Object.keys(node).some((key) => !allowed.includes(key))) throw new Error('组件属性不受支持');
            if (node.component === 'Text' && !(typeof node.text === 'string' && node.text.length <= 2000) && !(node.text && typeof node.text === 'object' && typeof node.text['@path'] === 'string' && Object.keys(node.text).length === 1)) throw new Error('文本无效');
            if (node.component === 'Column' || node.component === 'Row') {
              if (!Array.isArray(node.children) || node.children.length > 30 || node.children.some((id) => typeof id !== 'string')) throw new Error('子组件无效');
            }
            if (node.component === 'Button') {
              const event = node.action?.event;
              if (typeof node.child !== 'string' || !event || !['create_wordbook', 'add_words_to_wordbook'].includes(event.name) || !event.context || typeof event.context !== 'object' || Array.isArray(event.context)) throw new Error('按钮操作无效');
            }
            surface.nodes = [...surface.nodes.filter((n) => n.id !== node.id), node];
            if (surface.nodes.length > 60) throw new Error('组件过多');
          }
        }
      }
      for (const surface of surfaces.values()) {
        const walk = (id: string, seen: Set<string>, depth: number): void => {
          const node = surface.nodes.find((n) => n.id === id);
          if (!node || seen.has(id) || depth > 8) throw new Error('组件树无效');
          const next = new Set(seen).add(id);
          for (const child of node.children ?? (node.child ? [node.child] : [])) walk(child, next, depth + 1);
        };
        walk('root', new Set(), 0);
      }
    } catch { surfaces.clear(); }
    return '';
  });
  return { markdown, surfaces: [...surfaces.values()] };
}
