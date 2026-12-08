import { validateEntry } from '../core/ai';
import type { WordEntry } from '../types';
import { fetchWithBackoff, MANAGED_AI_URL } from './cloudAccount';

async function request(path: string, body: unknown | undefined, signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, body === undefined ? 3500 : 8000);
  try {
    const response = await fetchWithBackoff(`${MANAGED_AI_URL}/dictionary/${path}`, {
      signal: controller.signal,
      ...(body === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }),
    }, controller.signal);
    return response.ok ? await response.json() as { ready?: boolean; entries?: unknown[] } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function publicDictionaryReady(signal?: AbortSignal) {
  return (await request('ready', undefined, signal))?.ready === true;
}

export async function searchPublicDictionary(queries: string[], limit = 12, signal?: AbortSignal) {
  const terms = [...new Set(queries.map((item) => item.trim().slice(0, 160)).filter(Boolean))].slice(0, 12);
  if (!terms.length) return [];
  const result = await request('lookup', { queries: terms, limit }, signal);
  return (result?.entries ?? []).map(validateEntry).filter((item): item is WordEntry => !!item);
}

async function readWords(words: string[], signal: AbortSignal | undefined, onEntry: ((entry: WordEntry) => void) | undefined) {
  if (!onEntry) return (await request('lookup', { words }, signal))?.entries ?? [];
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 10000);
  const rows: WordEntry[] = [];
  try {
    const { fetch: expoFetch } = await import('expo/fetch');
    const response = await expoFetch(`${MANAGED_AI_URL}/dictionary/lookup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ words, stream: true }), signal: controller.signal,
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson') || !response.body) {
      return (await request('lookup', { words }, signal))?.entries ?? [];
    }
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    let buffer = '';
    while (!controller.signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const entry = validateEntry((JSON.parse(line) as { entry?: unknown }).entry);
        if (!entry) continue;
        rows.push(entry);
        onEntry(entry);
      }
    }
  } catch {
    // 已接收的词条仍可使用，剩余词条交给本地复用或补全。
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
  return rows;
}

export async function lookupPublicDictionary(words: string[], signal?: AbortSignal, onEntry?: (entry: WordEntry) => void) {
  const entries = new Map<string, WordEntry>();
  const unique = [...new Set(words.map((word) => word.trim().toLowerCase()).filter(Boolean))];
  for (let start = 0; start < unique.length && !signal?.aborted; start += 64) {
    const rows = await readWords(unique.slice(start, start + 64), signal, onEntry);
    for (const raw of rows) {
      const entry = validateEntry(raw);
      if (entry) entries.set(entry.id, entry);
    }
  }
  return entries;
}
