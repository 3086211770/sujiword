import AsyncStorage from '@react-native-async-storage/async-storage';
import { cloudError, cloudHeaders, fetchWithBackoff, MANAGED_AI_URL, signedInCloudHeaders, useCloudSession } from './cloudAccount';

export async function agentCloud<T = Record<string, unknown>>(name: string, args: Record<string, unknown>, signal?: AbortSignal, confirmed = false, requestId?: string, sessionMarker?: string): Promise<T> {
  const revision = useCloudSession.getState().revision;
  const headers = name === 'audit-local' ? await cloudHeaders() : await signedInCloudHeaders();
  if (!headers) throw new Error('请先登录使用云端工具');
  if (revision !== useCloudSession.getState().revision || (sessionMarker && !headers['X-Suji-Session']?.endsWith(sessionMarker))) throw new Error('账号已切换，请在当前账号重试');
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 18000);
  try {
    const response = await fetchWithBackoff(`${MANAGED_AI_URL}/account/agent-tool`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ name, args, confirmed, requestId }), signal: controller.signal }, controller.signal);
    if (!response.ok) throw await cloudError(response);
    return await response.json() as T;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}

type AuditEvent = { id: string; tool: string; status: string; elapsedMs: number;
  result?: { bookId?: string; wordCount?: number; addedCount?: number; source?: string; errorType?: string } };
let auditWrites = Promise.resolve();

export function recordAgentAudit(event?: AuditEvent, sessionMarker?: string) {
  const scope = sessionMarker ?? 'install';
  const key = `mw.agent.audit.${scope}`;
  auditWrites = auditWrites.then(async () => {
    const raw = await AsyncStorage.getItem(key);
    const queue: AuditEvent[] = raw ? JSON.parse(raw) : [];
    if (event) {
      queue.push(event);
      await AsyncStorage.setItem(key, JSON.stringify(queue.slice(-150)));
    }
    const pending = queue.slice(-150);
    for (const item of pending.slice(0, 16)) {
      const { id, ...data } = item;
      await agentCloud('audit-local', data, undefined, false, id, sessionMarker);
      pending.shift();
      await AsyncStorage.setItem(key, JSON.stringify(pending));
    }
  }).catch(() => undefined);
  return auditWrites;
}
