import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Easing, FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowDown, ArrowUp, Bot, History, Plus, Search, Sparkles, Square } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Card, GhostBtn, PageHeader, Sheet, Toast } from '../components/ui';
import { useNav } from '../nav';
import { dictionaryIndex, retrieveDictionary, runLearningAgent, type AgentMessage } from '../services/learningAgent';
import {
  canUseStudyProfile,
  currentCloudAccountId,
  readCloudQuota,
  signedInCloudHeaders,
  useCloudAccountSheet,
  useCloudSession,
  vipHonorific,
} from '../services/cloudAccount';
import { useBooks } from '../stores/bookStore';
import { useSettings } from '../stores/settingsStore';
import { useTheme } from '../themeCtx';
import { FONT_SIZE, hexToRgba, RADIUS, SPACE } from '../theme';
import { ChatMarkdown } from '../components/ChatMarkdown';
import { AgentUiSurface } from '../components/AgentUiSurface';
import AgentA2uiView from '../components/AgentA2uiView';
import { VipBadge } from '../components/VipBadge';
import { parseAgentUi } from '../core/agentUi';
import { agentCloud, recordAgentAudit } from '../services/agentCloud';
import { AGENT_TOOL_LABELS, materializeAgentBook, undoLocalAgentBook, type AgentToolRun } from '../services/learningAgentRuntime';
import { publicDictionaryReady, searchPublicDictionary } from '../services/publicDictionary';

type Session = { id: string; title: string; messages: AgentMessage[]; profile?: boolean };

function restoredMessage(message: AgentMessage): AgentMessage {
  return {
    ...message,
    parts: message.parts?.map((part) => part.type !== 'surface' ? part : {
      ...part,
      events: part.events.filter((event) => !event || typeof event !== 'object'
        || (!('callRendererFunction' in event) && !('agentFunctionResponse' in event))),
    }),
  };
}

const PROFILE_STARTERS = [
  '帮我复盘一下最近的学习情况',
  '我现在哪些词最容易错，该怎么记？',
  '我已经掌握得不错的词有哪些？',
  '结合我的薄弱词，给一份今天的复习建议',
];

const CHAT_STARTERS = ['举例说明 affect 和 effect 的用法', '解释一下 -able 和 -ible 的区别'];

export function AssistantScreen({ initial = '', search = false, profile = false, active = true }: {
  initial?: string; search?: boolean; profile?: boolean; active?: boolean;
}) {
  const t = useTheme();
  const nav = useNav();
  const books = useBooks((state) => state.books);
  const revision = useCloudSession((state) => state.revision);
  const vip = useCloudSession((state) => vipHonorific(state));
  const cloudSignedIn = useCloudSession((state) => Boolean(currentCloudAccountId(state)));
  const paidStudyProfile = useCloudSession((state) => canUseStudyProfile(state));
  const chatTrial = useCloudSession((state) => state.studyProfileTrial?.chat);
  const vipPerksEnabled = useSettings((state) => state.vipPerksEnabled !== false);
  const effectiveProfile = !search && profile;
  const profileChatTrialMode = effectiveProfile && cloudSignedIn && !paidStudyProfile;
  const profileChatExhausted = profileChatTrialMode && chatTrial != null && chatTrial.remaining <= 0;
  const [value, setValue] = useState(initial);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<AgentToolRun | null>(null);
  const confirmationReply = useRef<((accepted: boolean) => void) | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [historyKey, setHistoryKey] = useState('');
  const latestMessages = useRef<AgentMessage[]>([]);
  const historySync = useRef<Promise<unknown>>(Promise.resolve());
  const [step, setStep] = useState('');
  const [cardNotice, setCardNotice] = useState('');
  const cardNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashCardNotice = (msg: string) => {
    setCardNotice(msg);
    if (cardNoticeTimer.current) clearTimeout(cardNoticeTimer.current);
    cardNoticeTimer.current = setTimeout(() => {
      cardNoticeTimer.current = null;
      setCardNotice('');
    }, 2200);
  };
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [keyboardOverlap, setKeyboardOverlap] = useState(0);
  const layout = useRef<View>(null);
  const controller = useRef<AbortController | null>(null);
  const session = useRef('');
  const keepBottomAnchored = useRef(true);
  const isUserDragging = useRef(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [sliderDragging, setSliderDragging] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const pulse = useRef(new Animated.Value(0.45)).current;
  const term = useDeferredValue(value).trim();
  const index = useMemo(() => dictionaryIndex(books), [books]);
  const [cloudDictionary, setCloudDictionary] = useState(false);
  const [cloudResults, setCloudResults] = useState<{ term: string; hits: ReturnType<typeof retrieveDictionary> }>();
  const local = useMemo(() => {
    if (!search) return [];
    const localHits = retrieveDictionary(index, [term]);
    if (!(cloudDictionary && cloudResults?.term === term && cloudResults.hits.length)) return localHits;
    const seen = new Set(cloudResults.hits.map((h) => h.entry.id));
    const privateExtra = localHits.filter((h) => !seen.has(h.entry.id));
    return [...cloudResults.hits, ...privateExtra];
  }, [index, term, search, cloudDictionary, cloudResults]);

  useEffect(() => {
    if (!search || !active) return;
    const request = new AbortController();
    const probe = () => {
      void publicDictionaryReady(request.signal).then((ready) => {
        if (!request.signal.aborted) setCloudDictionary(ready);
      });
    };
    probe();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') probe();
    });
    return () => {
      sub.remove();
      request.abort();
    };
  }, [search, active]);

  useEffect(() => {
    if (!search || !active || cloudDictionary) return;
    const request = new AbortController();
    const timer = setInterval(() => {
      void publicDictionaryReady(request.signal).then((ready) => {
        if (ready && !request.signal.aborted) setCloudDictionary(true);
      });
    }, 6000);
    return () => { clearInterval(timer); request.abort(); };
  }, [search, active, cloudDictionary]);

  useEffect(() => {
    if (!search || !active || !term) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      if (!cloudDictionary) {
        void publicDictionaryReady(request.signal).then((ready) => {
          if (ready && !request.signal.aborted) setCloudDictionary(true);
        });
        return;
      }
      void searchPublicDictionary([term], 20, request.signal).then((entries) => {
        if (!request.signal.aborted) setCloudResults({ term, hits: entries.map((entry) => ({ entry, bookName: '公共词库' })) });
      });
    }, 240);
    return () => { clearTimeout(timer); request.abort(); };
  }, [search, active, term, cloudDictionary]);

  useEffect(() => {
    if (!step) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [step, pulse]);

  const measureKeyboard = React.useCallback(() => {
    if (Platform.OS !== 'android' || !active || keyboardTop === null) return;
    layout.current?.measureInWindow((_, y, __, height) => {
      setKeyboardOverlap(Math.max(0, y + height - keyboardTop));
    });
  }, [active, keyboardTop]);
  useEffect(() => {
    if (Platform.OS !== 'android' || !active) {
      setKeyboardTop(null);
      setKeyboardOverlap(0);
      return;
    }
    const show = Keyboard.addListener('keyboardDidShow', ({ endCoordinates }) => setKeyboardTop(endCoordinates.screenY));
    const hide = Keyboard.addListener('keyboardDidHide', () => { setKeyboardTop(null); setKeyboardOverlap(0); });
    return () => { show.remove(); hide.remove(); };
  }, [active]);
  useEffect(() => { measureKeyboard(); }, [measureKeyboard]);

  useEffect(() => {
    let mounted = true;
    setHistoryKey(''); setSessions([]); setMessages([]); setConfirmation(null); session.current = '';
    latestMessages.current = [];
    keepBottomAnchored.current = true; setShowScrollToBottom(false); setSliderDragging(false);
    if (!search) void (async () => {
      const headers = await signedInCloudHeaders();
      const marker = headers?.['X-Suji-Session'].slice(-16) ?? 'guest';
      const key = `mw.assistant.history.v3.${effectiveProfile ? 'profile' : 'chat'}.${marker}`;
      const valid = (value: unknown): value is Session => {
        if (!value || typeof value !== 'object') return false;
        const item = value as Session;
        return typeof item.id === 'string' && typeof item.title === 'string' && Array.isArray(item.messages) && item.messages.every((m) => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string');
      };
      const raw = effectiveProfile ? null : await AsyncStorage.getItem(key)
        ?? (marker === 'guest' ? await AsyncStorage.getItem('mw.assistant.history.v2.guest') : null);
      const local: unknown = raw ? JSON.parse(raw) : [];
      let saved = Array.isArray(local) ? local.filter(valid) : [];
      if (headers) {
        try {
          const remote = await agentCloud<{ sessions: unknown[] }>('sessions-list', { profile: effectiveProfile }, undefined, false, undefined, marker);
          saved = [...saved, ...remote.sessions.filter(valid).filter((s) => !saved.some((v) => v.id === s.id))].slice(0, 30);
        } catch { /* 历史同步失败时继续使用当前会话的本地历史。 */ }
      }
      if (mounted) { setSessions(saved); setHistoryKey(key); }
    })().catch(() => { if (mounted) setError('读取对话历史失败，请重进页面重试'); });
    return () => { mounted = false; controller.current?.abort(); confirmationReply.current?.(false); confirmationReply.current = null; };
  }, [revision, search, effectiveProfile]);

  useEffect(() => {
    return useCloudSession.subscribe((current, previous) => {
      if (current.revision === previous.revision) return;
      controller.current?.abort();
      controller.current = null;
      session.current = '';
      latestMessages.current = [];
      keepBottomAnchored.current = true;
      setShowScrollToBottom(false);
      setSliderDragging(false);
      setMessages([]);
      setStep('');
      setValue('');
    });
  }, []);

  const reset = () => {
    controller.current?.abort();
    confirmationReply.current?.(false); confirmationReply.current = null; setConfirmation(null);
    controller.current = null;
    session.current = '';
    setStep('');
    setError('');
    setValue('');
    latestMessages.current = [];
    keepBottomAnchored.current = true;
    setShowScrollToBottom(false);
    setSliderDragging(false);
    setMessages([]);
  };

  const persist = (id: string, updated: AgentMessage[]) => {
    if (search || !historyKey || !updated.length) return;
    // 控制单条云端会话和本地存储大小，避免长对话超出 Android 存储读取窗口。
    const item = JSON.parse(JSON.stringify({ id, profile: effectiveProfile, title: updated[0].content.slice(0, 40), messages: updated.slice(-60) }, (key, value: unknown) => {
      if (key === 'content' && typeof value === 'string') return value.length > 8000 ? value.slice(0, 8000) + '\n\n（历史记录已截断）' : value;
      if (key === 'text' && typeof value === 'string') return value.slice(0, 8000);
      if (key === 'tools' && Array.isArray(value)) return value.slice(-48);
      if (key === 'summary' && typeof value === 'string') return value.slice(0, 300);
      if (key === 'args' && value && typeof value === 'object') {
        const raw = JSON.stringify(value);
        return raw.length > 1000 ? { 参数摘录: raw.slice(0, 900) } : value;
      }
      return value;
    })) as Session;
    while (JSON.stringify(item).length > 90000 && item.messages.length > 2) item.messages.splice(0, 2);
    setSessions((previous) => {
      const saved = [item, ...previous.filter((s) => s.id !== id)].slice(0, 30);
      while (saved.length > 1 && JSON.stringify(saved).length > 500000) saved.pop();
      if (!effectiveProfile) void AsyncStorage.setItem(historyKey, JSON.stringify(saved)).catch(() => undefined);
      return saved;
    });
    if (!historyKey.endsWith('.guest')) {
      const marker = historyKey.split('.').at(-1);
      historySync.current = historySync.current.catch(() => undefined).then(() => agentCloud('sessions-save', { session: item }, undefined, false, undefined, marker)).catch(() => undefined);
    }
  };

  const confirmTool = (tool: AgentToolRun) => new Promise<boolean>((resolve) => {
    confirmationReply.current = resolve;
    setConfirmation(tool);
  });
  const answerConfirmation = (accepted: boolean) => {
    confirmationReply.current?.(accepted); confirmationReply.current = null; setConfirmation(null);
  };

  const undo = async (messageIndex: number, tool: AgentToolRun) => {
    if (controller.current || !tool.actionId) return;
    try {
      if (tool.localChange) {
        await undoLocalAgentBook(tool);
        const marker = (await signedInCloudHeaders())?.['X-Suji-Session'].slice(-16);
        void recordAgentAudit({ id: tool.id, tool: tool.name, status: 'undone', elapsedMs: 0 }, marker);
      }
      else {
        const result = await agentCloud<{ bookId: string; words: string[] | null }>('undo', { actionId: tool.actionId });
        if (result.words === null) await useBooks.getState().remove(result.bookId);
        else await materializeAgentBook(result.bookId, index);
      }
      const updated = messages.map((m, i) => i === messageIndex ? { ...m, tools: m.tools?.map((r) => r.id === tool.id ? { ...r, status: 'undone' as const, summary: '已撤销' } : r) } : m);
      latestMessages.current = updated;
      setMessages(updated); persist(session.current, updated);
    } catch (err) { setError(err instanceof Error ? err.message : '撤销失败'); }
  };

  const ask = async (override?: string, label?: string) => {
    const question = (override ?? value).trim();
    if (!question || controller.current || (!search && !historyKey)) return;
    const request = new AbortController();
    controller.current = request;
    session.current ||= Date.now().toString(36);
    const current = session.current;
    const turn: AgentMessage = { role: 'user', content: label ?? question };
    const transcript = search ? [] : latestMessages.current;
    const next = [...transcript, turn];
    let partial: AgentMessage = { role: 'assistant', content: '' };
    latestMessages.current = [...next, partial];
    let renderTimer: ReturnType<typeof setTimeout> | undefined;
    const updatePartial = () => {
      if (request.signal.aborted || controller.current !== request) return;
      latestMessages.current = [...next, { ...partial }];
      if (!renderTimer) renderTimer = setTimeout(() => {
        renderTimer = undefined;
        if (!request.signal.aborted && controller.current === request) setMessages([...next, { ...partial }]);
      }, 32);
    };
    setMessages(next);
    keepBottomAnchored.current = true;
    setShowScrollToBottom(false);
    requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: true }));
    if (!effectiveProfile) persist(current, next);
    if (!search && !override) setValue('');
    setError('');
    try {
      const reply = await runLearningAgent({
        question,
        transcript,
        index,
        mode: search ? 'search' : effectiveProfile ? 'profile' : 'chat',
        cloudDictionary,
        sessionId: current,
        signal: request.signal,
        onStep: setStep,
        onDelta: (delta) => { partial = { ...partial, content: partial.content + delta }; updatePartial(); },
        onTools: (tools) => { partial = { ...partial, tools }; updatePartial(); },
        onParts: (parts) => { partial = { ...partial, parts }; updatePartial(); },
        confirmTool,
      });
      if (request.signal.aborted) return;
      const updated = [...next, reply];
      setMessages(updated);
      latestMessages.current = updated; persist(current, updated);
      if (profileChatTrialMode) void readCloudQuota().catch(() => undefined);
    } catch (err) {
      if (!request.signal.aborted) {
        setError((err as Error).message || 'AI 暂不可用');
        persist(current, latestMessages.current);
        if (profileChatTrialMode) void readCloudQuota().catch(() => undefined);
      }
    } finally {
      if (renderTimer) clearTimeout(renderTimer);
      if (controller.current === request) {
        controller.current = null;
        setStep('');
      }
    }
  };

  const stop = () => {
    controller.current?.abort();
    answerConfirmation(false);
    const updated = latestMessages.current.map((m) => ({ ...m, tools: m.tools?.map((tool) => tool.status === 'running' || tool.status === 'confirm' ? { ...tool, status: 'cancelled' as const, summary: '已停止' } : tool) }));
    latestMessages.current = updated;
    setMessages(updated); persist(session.current, updated);
    controller.current = null;
    setStep('');
  };

  const results = (
    <View style={{ gap: SPACE.sm }}>
      {term ? books.filter((book) => book.name.includes(term)).map((book) => (
        <Pressable key={book.id} onPress={() => nav.go('bookWords', { bookId: book.id })}>
          <Text style={{ color: t.primary }}>{book.name} · 词书</Text>
        </Pressable>
      )) : null}
      {term && !local.length ? <Text style={{ color: t.text2 }}>未找到匹配词条</Text> : null}
    </View>
  );

  const cards = useMemo(() => {
    const collected = new Map<string, { anchor: string; events: unknown[] }>();
    messages.forEach((message, messageIndex) => message.parts?.forEach((part, partIndex) => {
      if (part.type !== 'surface') return;
      const current = collected.get(part.id);
      if (current) current.events.push(...part.events);
      else collected.set(part.id, { anchor: `${messageIndex}:${partIndex}`, events: [...part.events] });
    }));
    return collected;
  }, [messages]);

  const toolStep = (tool: AgentToolRun, messageIndex: number) => (
    <View key={tool.id} style={{ paddingVertical: SPACE.xs, paddingHorizontal: SPACE.sm, borderRadius: RADIUS.chip, backgroundColor: t.surface2, gap: SPACE.xs }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: expandedTools[tool.id] === true }}
        onPress={() => setExpandedTools((state) => ({ ...state, [tool.id]: !state[tool.id] }))}>
        <Text style={{ color: tool.status === 'failed' ? t.danger : t.text2, fontSize: FONT_SIZE.small }}>
          {AGENT_TOOL_LABELS[tool.name] ?? '工具调用'} · {({ running: '处理中', confirm: '等待确认', success: '已完成', failed: '失败', cancelled: '已取消', undone: '已撤销' })[tool.status]}
        </Text>
      </Pressable>
      {expandedTools[tool.id] || tool.status === 'failed' || tool.status === 'confirm' ? (
        <Text selectable style={{ color: t.text2 }}>{tool.summary || (typeof tool.args.name === 'string' ? tool.args.name : '正在处理')}</Text>
      ) : null}
      {tool.bookId && tool.localChange && tool.status === 'success' ? (
        <GhostBtn label="打开本机词书" onPress={() => nav.go('bookWords', { bookId: tool.bookId! })} />
      ) : null}
      {tool.actionId && tool.status === 'success' ? <GhostBtn label="撤销这次修改" onPress={() => void undo(messageIndex, tool)} /> : null}
    </View>
  );

  const conversation = (
    <View style={{ gap: SPACE.md }}>
      {messages.map(({ role, content, sources, syncedMemory, tools, parts }, i) =>
        role === 'user' ? (
          <View
            key={i}
            style={{
              alignSelf: 'flex-end',
              maxWidth: '86%',
              backgroundColor: t.primary,
              borderRadius: RADIUS.card,
              borderBottomRightRadius: 6,
              paddingHorizontal: SPACE.md,
              paddingVertical: SPACE.sm + 2,
            }}
          >
            <Text selectable style={{ color: t.onPrimary, fontSize: FONT_SIZE.body, lineHeight: 23 }}>
              {content}
            </Text>
          </View>
        ) : (() => {
          const assistantBadge = (
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <Bot size={14} color={t.primary} />
              <Text style={{ color: t.primary, fontSize: FONT_SIZE.tiny, fontWeight: '700' }}>
                {effectiveProfile ? '档案记忆教练' : '学习助手'}
              </Text>
              {vip && vipPerksEnabled ? <VipBadge vip={vip} compact /> : null}
            </View>
          );
          const syncBanner = syncedMemory?.memory || syncedMemory?.tuningNote ? (
            <View
              style={{
                marginTop: SPACE.xs,
                paddingHorizontal: SPACE.sm,
                paddingVertical: 6,
                borderRadius: RADIUS.chip,
                backgroundColor: t.primaryWeak,
                gap: 2,
              }}
            >
              <Text style={{ color: t.primary, fontSize: FONT_SIZE.tiny, fontWeight: '700' }}>
                已同步至总结档案 AI 与速记自适应算法
              </Text>
              <Text style={{ color: t.text2, fontSize: FONT_SIZE.tiny, lineHeight: 17 }}>
                {[syncedMemory.memory, syncedMemory.tuningNote].filter(Boolean).join(' · ')}
              </Text>
            </View>
          ) : null;
          const renderA2uiCard = (surfaceId: string, events: unknown[], key: string) => (
            <AgentA2uiView
              key={key}
              events={events}
              disabled={Boolean(step)}
              onGestureLockChange={setSliderDragging}
              onPresetPrompt={(prompt) => {
                if (step) {
                  flashCardNotice('助手正在思考，请稍后再操作卡片');
                  return;
                }
                void ask(prompt);
              }}
              onAction={(action) => {
                if (step) {
                  flashCardNotice('助手正在思考，请稍后再操作卡片');
                  return;
                }
                if (action.name === 'eta.preset_prompt' && typeof action.context.prompt === 'string') {
                  void ask(action.context.prompt);
                  return;
                }
                const ctx = Object.keys(action.context).length ? `；参数：${JSON.stringify(action.context)}` : '';
                void ask(
                  `卡片操作：${action.name}${ctx}。请结合当前对话继续处理。`,
                  action.label || `卡片操作：${action.name}`,
                );
              }}
            />
          );

          const blocks: React.ReactNode[] = [];
          let headerShown = false;
          if (parts?.length) {
            let group: React.ReactNode[] = [];
            const flushGroup = (key: string, includeSync = false) => {
              if (!group.length && !(includeSync && syncBanner)) return;
              const showHeader = !headerShown;
              headerShown = true;
              blocks.push(
                <Card
                  key={key}
                  style={{
                    padding: SPACE.md,
                    gap: SPACE.sm,
                    borderColor: t.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  }}
                >
                  {showHeader ? assistantBadge : null}
                  {group}
                  {includeSync ? syncBanner : null}
                </Card>,
              );
              group = [];
            };
            parts.forEach((part, partIndex) => {
              if (part.type === 'text') {
                const md = parseAgentUi(part.text).markdown;
                if (md.trim()) {
                  group.push(
                    <ChatMarkdown key={partIndex} content={md} sources={sources}
                      onOpenWord={(wordId, bookId) => nav.go('detail', { wordId, bookId })} />,
                  );
                }
                return;
              }
              if (part.type === 'tool') {
                const tool = tools?.find((item) => item.id === part.id);
                if (tool) group.push(toolStep(tool, i));
                return;
              }
              const card = cards.get(part.id);
              if (!card || card.anchor !== `${i}:${partIndex}`) return;
              flushGroup(`grp-${partIndex}`);
              if (!headerShown) {
                headerShown = true;
                blocks.push(<View key={`hdr-${partIndex}`} style={{ paddingHorizontal: SPACE.xs }}>{assistantBadge}</View>);
              }
              blocks.push(renderA2uiCard(part.id, card.events, `${session.current}:${part.id}`));
            });
            flushGroup('grp-tail', true);
          } else {
            const parsed = parseAgentUi(content);
            if (parsed.markdown.trim() || tools?.length || syncBanner || !parsed.surfaces.length) {
              headerShown = true;
              blocks.push(
                <Card
                  key="text-card"
                  style={{
                    padding: SPACE.md,
                    gap: SPACE.sm,
                    borderColor: t.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  }}
                >
                  {assistantBadge}
                  {parsed.markdown.trim() || !parsed.surfaces.length ? (
                    <ChatMarkdown content={parsed.markdown} sources={sources}
                      onOpenWord={(wordId, bookId) => nav.go('detail', { wordId, bookId })} />
                  ) : null}
                  {tools?.map((tool) => toolStep(tool, i))}
                  {syncBanner}
                </Card>,
              );
            }
            parsed.surfaces.forEach((surface) => {
              if (!headerShown) {
                headerShown = true;
                blocks.push(<View key={`hdr-${surface.id}`} style={{ paddingHorizontal: SPACE.xs }}>{assistantBadge}</View>);
              }
              blocks.push(
                <AgentUiSurface key={surface.id} surface={surface} onAction={(name, args) => {
                  if (step) {
                    flashCardNotice('助手正在思考，请稍后再点击卡片');
                    return;
                  }
                  void ask(`请执行 ${name}，参数：${JSON.stringify(args)}。执行前展示确认。`);
                }} />,
              );
            });
          }

          return (
            <View key={i} style={{ gap: SPACE.sm }}>
              {blocks}
              {sources?.length ? (
                <Card style={{ padding: SPACE.sm, gap: SPACE.xs }}>
                  <Text style={{ color: t.text, fontWeight: '700', fontSize: FONT_SIZE.small }}>词库来源</Text>
                  {sources.map((source) => (
                    <Pressable
                      key={source.id}
                      accessibilityRole="button"
                      onPress={() => nav.go('detail', { wordId: source.wordId, bookId: source.bookId })}
                      style={{ minHeight: 34, justifyContent: 'center' }}
                    >
                      <Text style={{ color: t.primary, fontSize: FONT_SIZE.small }}>[{source.id}] {source.label}</Text>
                    </Pressable>
                  ))}
                </Card>
              ) : null}
            </View>
          );
        })(),
      )}
      {step ? (
        <Animated.View
          style={{
            opacity: pulse,
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: SPACE.md,
            paddingVertical: SPACE.sm,
            borderRadius: RADIUS.chip,
            backgroundColor: t.surface,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: t.border,
          }}
        >
          <Sparkles size={15} color={t.primary} />
          <Text accessibilityLiveRegion="polite" style={{ color: t.text2, fontSize: FONT_SIZE.small }}>
            {step}
          </Text>
        </Animated.View>
      ) : null}
      {error ? (
        <Card style={{ padding: SPACE.sm, backgroundColor: t.dangerWeak, borderColor: hexToRgba(t.danger, 0.3) }}>
          <Text style={{ color: t.danger, fontSize: FONT_SIZE.small }}>{error}</Text>
        </Card>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView edges={['bottom']} style={{ flex: 1, backgroundColor: t.bg }}>
      <View ref={layout} collapsable={false} onLayout={measureKeyboard} style={{ flex: 1, paddingBottom: keyboardOverlap }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <PageHeader
            title={search ? '全局搜索' : effectiveProfile ? '个人知识档案 AI' : '学习助手'}
            right={
              !search ? (
                <View style={{ flexDirection: 'row', gap: SPACE.xs }}>
                  <GhostBtn label="历史" icon={<History size={15} color={t.text} />} onPress={() => setHistoryOpen(true)} />
                  <GhostBtn label="新对话" icon={<Plus size={15} color={t.text} />} onPress={reset} />
                </View>
              ) : undefined
            }
          />
          {!search && !cloudSignedIn ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                useCloudAccountSheet.getState().open(
                  'register',
                  '免费注册账号后即可使用 AI 助手：立送 100 点初始额度 + 每日 5 倍免费点数 + 个人知识档案免费体验！',
                )
              }
              style={{
                marginHorizontal: SPACE.page,
                marginBottom: SPACE.xs,
                paddingHorizontal: SPACE.md,
                paddingVertical: SPACE.sm,
                borderRadius: RADIUS.btn,
                backgroundColor: t.primaryWeak,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: hexToRgba(t.primary, 0.35),
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACE.sm,
              }}
            >
              <Sparkles size={15} color={t.primary} />
              <Text style={{ flex: 1, color: t.text, fontSize: FONT_SIZE.caption, lineHeight: 17 }}>
                免费注册账号即可用 AI：立送 100 点初始额度 + 每天免费额度翻 5 倍
              </Text>
              <Text style={{ color: t.primary, fontSize: FONT_SIZE.caption, fontWeight: '800' }}>去注册</Text>
            </Pressable>
          ) : null}
          {profileChatTrialMode ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => nav.go('user')}
              style={{
                marginHorizontal: SPACE.page,
                marginBottom: SPACE.xs,
                paddingHorizontal: SPACE.md,
                paddingVertical: SPACE.sm,
                borderRadius: RADIUS.btn,
                backgroundColor: profileChatExhausted ? t.dangerWeak : t.primaryWeak,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: hexToRgba(profileChatExhausted ? t.danger : t.primary, 0.35),
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACE.sm,
              }}
            >
              <Sparkles size={15} color={profileChatExhausted ? t.danger : t.primary} />
              <Text style={{ flex: 1, color: t.text, fontSize: FONT_SIZE.caption, lineHeight: 17 }}>
                {profileChatExhausted
                  ? '个人知识档案 5 次免费对话体验已用完，开通云端进阶月卡或独立算力包即可无限继续'
                  : `免费体验个人知识档案对话 · 剩余 ${chatTrial?.remaining ?? 5}/${chatTrial?.limit ?? 5} 次（用完后需开通会员继续）`}
              </Text>
              <Text style={{ color: profileChatExhausted ? t.danger : t.primary, fontSize: FONT_SIZE.caption, fontWeight: '800' }}>
                {profileChatExhausted ? '去开通' : '看会员'}
              </Text>
            </Pressable>
          ) : null}
          {search ? (
            <FlatList
              style={{ flex: 1 }}
              data={local}
              keyExtractor={({ entry }) => entry.id}
              nestedScrollEnabled
              scrollEnabled={!sliderDragging}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: SPACE.page, gap: SPACE.sm }}
              ListHeaderComponent={<View style={{ gap: SPACE.md }}>{conversation}{results}</View>}
              renderItem={({ item: { entry, bookId } }) => (
                <Pressable accessibilityRole="button" onPress={() => nav.go('detail', { wordId: entry.id, bookId })}>
                  <Card style={{ padding: SPACE.sm }}>
                    <Text style={{ color: t.primary, fontWeight: '700' }}>{entry.word}</Text>
                    <Text numberOfLines={2} style={{ color: t.text2 }}>{entry.senses[0]?.meaning}</Text>
                  </Card>
                </Pressable>
              )}
            />
          ) : (
            <View style={{ flex: 1 }}>
              <ScrollView
                ref={scroll}
                style={{ flex: 1 }}
                nestedScrollEnabled
                scrollEnabled={!sliderDragging}
                scrollEventThrottle={16}
                keyboardShouldPersistTaps="handled"
                onScrollBeginDrag={() => { isUserDragging.current = true; }}
                onScrollEndDrag={() => { isUserDragging.current = false; }}
                onScroll={(event) => {
                  const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
                  const atBottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - 48;
                  keepBottomAnchored.current = atBottom;
                  setShowScrollToBottom(!atBottom && messages.length > 0);
                }}
                onContentSizeChange={() => {
                  if (messages.length && keepBottomAnchored.current && !isUserDragging.current) {
                    scroll.current?.scrollToEnd({ animated: false });
                  }
                }}
                contentContainerStyle={{ padding: SPACE.page, flexGrow: 1 }}
              >
                {messages.length ? (
                  conversation
                ) : (
                  <View style={{ flex: 1, justifyContent: 'center', gap: SPACE.md }}>
                    <Card style={{ padding: SPACE.lg, gap: SPACE.md }}>
                      <View
                        style={{
                          width: 54,
                          height: 54,
                          borderRadius: 27,
                          backgroundColor: t.primaryWeak,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Sparkles size={26} color={t.primary} />
                      </View>
                      <View style={{ gap: 4 }}>
                        <Text style={{ color: t.text, fontSize: FONT_SIZE.headline, fontWeight: '800' }}>
                          {effectiveProfile ? '聊聊你的记忆档案' : '今天想学什么？'}
                        </Text>
                        <Text style={{ color: t.text2, fontSize: FONT_SIZE.small, lineHeight: 20 }}>
                          {effectiveProfile
                            ? '我已记下你的答题记录、熟练词与薄弱点，也可以把你的偏好同步给总结档案与速记自适应算法。'
                            : '可以问词汇用法、词根联想、短语和语法。'}
                        </Text>
                      </View>
                    </Card>
                    <View style={{ gap: SPACE.xs }}>
                      {(effectiveProfile ? PROFILE_STARTERS : CHAT_STARTERS).map((hint) => (
                        <Pressable
                          key={hint}
                          onPress={() => void ask(hint)}
                          style={({ pressed }) => ({
                            backgroundColor: t.surface,
                            borderRadius: RADIUS.card,
                            borderWidth: 1,
                            borderColor: t.border,
                            paddingHorizontal: SPACE.md,
                            paddingVertical: SPACE.md - 2,
                            opacity: pressed ? 0.85 : 1,
                          })}
                        >
                          <Text style={{ color: t.primary, fontSize: FONT_SIZE.body, fontWeight: '600' }}>{hint}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                )}
              </ScrollView>
              {messages.length > 0 && showScrollToBottom ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="回到底部"
                  onPress={() => {
                    keepBottomAnchored.current = true;
                    setShowScrollToBottom(false);
                    scroll.current?.scrollToEnd({ animated: true });
                  }}
                  style={({ pressed }) => ({
                    position: 'absolute',
                    right: SPACE.page,
                    bottom: SPACE.md,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: SPACE.xs,
                    paddingHorizontal: SPACE.md,
                    paddingVertical: SPACE.sm,
                    borderRadius: RADIUS.sheet,
                    backgroundColor: t.surface,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: t.border,
                    elevation: 3,
                    opacity: pressed ? 0.85 : 1,
                  })}
                >
                  <ArrowDown size={15} color={t.primary} />
                  <Text style={{ color: t.primary, fontSize: FONT_SIZE.small, fontWeight: '600' }}>回到底部</Text>
                </Pressable>
              ) : null}
            </View>
          )}
          <View
            style={{
              paddingHorizontal: SPACE.page,
              paddingTop: SPACE.sm,
              paddingBottom: Platform.OS === 'android' && keyboardTop === null ? SPACE.tap + SPACE.sm : SPACE.sm,
              backgroundColor: 'transparent',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-end',
                backgroundColor: t.surface,
                borderWidth: 1,
                borderColor: t.border,
                padding: SPACE.xs,
                borderRadius: RADIUS.card,
                gap: SPACE.sm,
              }}
            >
              <TextInput
                value={value}
                onChangeText={setValue}
                placeholder={search ? '搜单词、释义或词根' : effectiveProfile ? '聊聊掌握词、学习偏好或调整节奏' : '问单词、短语或语法'}
                placeholderTextColor={t.text3}
                multiline={!search}
                maxLength={800}
                accessibilityLabel={search ? '搜索词库' : '输入消息'}
                style={{ flex: 1, maxHeight: 115, minHeight: SPACE.tap, color: t.text, padding: SPACE.sm }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={step ? '停止' : search ? 'AI 搜索' : '发送'}
                disabled={!step && (!value.trim() || (!search && !historyKey))}
                onPress={step ? stop : () => void ask()}
                style={{
                  borderRadius: RADIUS.chip,
                  width: SPACE.tap,
                  height: SPACE.tap,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: value.trim() || step ? t.primary : t.surface2,
                }}
              >
                {step ? (
                  <Square size={17} color={t.onPrimary} />
                ) : search ? (
                  <Search size={19} color={value.trim() ? t.onPrimary : t.text2} />
                ) : (
                  <ArrowUp size={20} color={value.trim() ? t.onPrimary : t.text2} />
                )}
              </Pressable>
            </View>
          </View>
          <Sheet visible={historyOpen} onClose={() => setHistoryOpen(false)} maxHeightRatio={0.7}>
            <Text style={{ color: t.text, fontSize: FONT_SIZE.title, fontWeight: '700' }}>对话历史</Text>
            <ScrollView style={{ marginTop: SPACE.md }}>
              {!sessions.length ? (
                <Text style={{ color: t.text2 }}>暂无已保存的对话</Text>
              ) : (
                sessions.map((item) => (
                  <GhostBtn
                    key={item.id}
                    label={item.title}
                    style={{ marginBottom: SPACE.xs }}
                    onPress={() => {
                      reset();
                      session.current = item.id;
                      const restored = item.messages.map(restoredMessage);
                      latestMessages.current = restored;
                      setMessages(restored);
                      setHistoryOpen(false);
                    }}
                  />
                ))
              )}
            </ScrollView>
          </Sheet>
          <Sheet visible={!!confirmation} onClose={() => answerConfirmation(false)} maxHeightRatio={0.65}>
            <Text style={{ color: t.text, fontSize: FONT_SIZE.title, fontWeight: '700' }}>
              {confirmation ? AGENT_TOOL_LABELS[confirmation.name] : '确认操作'}
            </Text>
            <ScrollView style={{ marginVertical: 12 }}>
              {confirmation?.name === 'save_learning_preference' ? (
                <Text selectable style={{ color: t.text }}>{String(confirmation.args.memory ?? '')}</Text>
              ) : (
                <>
                  <Text style={{ color: t.text2 }}>
                    {confirmation?.name === 'create_wordbook' ? String(confirmation.args.name ?? '') :
                      books.find((book) => book.id === confirmation?.args.bookId)?.name ?? '本机词书'}
                  </Text>
                  {Array.isArray(confirmation?.args.words) && confirmation.args.words.length > 0 ? (
                    <Text selectable style={{ color: t.text, marginTop: SPACE.sm }}>
                      {confirmation.args.words.filter((word) => typeof word === 'string').join('、')}
                    </Text>
                  ) : null}
                </>
              )}
            </ScrollView>
            <GhostBtn label="确认执行" onPress={() => answerConfirmation(true)} />
            <GhostBtn label="取消" onPress={() => answerConfirmation(false)} />
          </Sheet>
        </KeyboardAvoidingView>
      </View>
      <Toast text={cardNotice} />
    </SafeAreaView>
  );
}
