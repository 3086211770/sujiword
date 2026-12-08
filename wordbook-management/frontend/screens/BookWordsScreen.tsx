/** 浏览某本词书的全部单词：搜索 + 按状态筛选 + 进入详情；自建词书还能加词/删词 */
import React, { useMemo, useState } from 'react';
import { Alert, FlatList, PanResponder, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { ChevronRight, Plus, Repeat2, Search, Trash2, X } from 'lucide-react-native';
import { Card, GhostBtn, PageHeader, PrimaryBtn, ProgressBar, Sheet, Tag } from '../components/ui';
import { EmptySearchIllustration } from '../components/Illustrations';
import { AddToBookSheet } from '../components/AddToBookSheet';
import { launchStudyWithSetup } from '../components/FirstStudySetupSheet';
import { parseBookTxt, wordsToEntries } from '../core/bookTxt';
import { checkupBook, checkupLine, type BookCheckup } from '../core/checkup';
import { getAllProgress } from '../core/storage';
import { fillEntryFields, generateEntries, MANAGED_AI, missingFields } from '../core/ai';
import { prefetchWords } from '../services/audio';
import { canImportInto, useBooks, WRONG_BOOK_ID } from '../stores/bookStore';
import { useProgress } from '../stores/progressStore';
import { dailyNewQuota, useSettings } from '../stores/settingsStore';
import { useNav } from '../nav';
import { useTheme } from '../themeCtx';
import { FONT_SIZE, RADIUS, SPACE } from '../theme';
import type { WordEntry } from '../types';
import { dayKey } from '../utils/date';

type Filter = 'all' | 'new' | 'learning' | 'mastered';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'new', label: '未学' },
  { id: 'learning', label: '学习中' },
  { id: 'mastered', label: '已掌握' },
];
const PAGE_SIZE = 160;

export function BookWordsScreen({ bookId, active = true }: { bookId: string; active?: boolean }) {
  const t = useTheme();
  const nav = useNav();
  const books = useBooks((s) => s.books);
  const activeMap = useProgress((s) => s.bookId === bookId ? s.map : undefined);
  const firstSeen = useProgress((s) => s.firstSeen);
  const listRef = React.useRef<FlatList<WordEntry>>(null);
  const scrollOffsetRef = React.useRef(0);
  const wasActiveRef = React.useRef(active);
  const [q, setQ] = useState('');
  const deferredQuery = React.useDeferredValue(q);
  const [filter, setFilter] = useState<Filter>('all');
  const [order, setOrder] = useState<'recent' | 'spelling'>('spelling');
  const [hideMeanings, setHideMeanings] = useState(false);
  const [editingList, setEditingList] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [adding, setAdding] = useState<WordEntry[]>([]);
  const [progress, setBookProgress] = useState<Awaited<ReturnType<typeof getAllProgress>>>(new Map());
  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  /**
   * 加完词之后自动合成词条/发音的进度。
   * 加进来的词如果本地没有现成词条，只有一句「(待生成释义)」，
   * 所以这里接手把它补齐——否则用户加完词点进去全是占位，等于白加。
   */
  const synthRunning = React.useRef(false);
  const [synth, setSynth] = useState<{ text: string; ratio: number } | null>(null);

  const book = books.find((b) => b.id === bookId);
  const map = useMemo(() => Object.fromEntries(progress), [progress]);
  const hasMissingEntries = useMemo(() => book && canImportInto(book) && book.entries.some((entry) =>
    missingFields(entry).length > 0), [book]);
  /*
    词书体检报告。
    跨所有词书查一次进度（所以是异步的），算完缓存住，别每帧都算。
  */
  const [checkup, setCheckup] = useState<BookCheckup | null>(null);
  React.useEffect(() => {
    let alive = true;
    void (async () => {
      if (!book) return;
      try {
        const everywhere = await getAllProgress();
        if (!alive) return;
        setBookProgress(everywhere);
        setCheckup(
          checkupBook(book, new Map(Object.entries(useProgress.getState().map)), everywhere, dailyNewQuota(useSettings.getState().dailyGoal)),
        );
      } catch {
        // 体检算不出来不影响用词表
      }
    })();
    return () => {
      alive = false;
    };
  }, [book]);

  React.useEffect(() => {
    const returning = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (!returning) return;
    const savedOffset = scrollOffsetRef.current;
    let alive = true;
    if (book) {
      void getAllProgress()
        .then((everywhere) => {
          if (!alive) return;
          setBookProgress(everywhere);
          setCheckup(
            checkupBook(book, new Map(Object.entries(useProgress.getState().map)), everywhere, dailyNewQuota(useSettings.getState().dailyGoal)),
          );
        })
        .catch(() => undefined);
    }
    if (savedOffset > 0) {
      requestAnimationFrame(() => {
        if (alive) listRef.current?.scrollToOffset({ offset: savedOffset, animated: false });
      });
    }
    return () => {
      alive = false;
    };
  }, [active, book]);

  const studyStatus = (id: string) => {
    const p = activeMap?.[id]?.repetitions ? activeMap[id] : map[id];
    return p?.status === 'mastered' ? 'mastered'
      : firstSeen.has(id) || (p?.repetitions ?? 0) > 0 ? 'learning' : 'new';
  };
  const lastStudy = (id: string) => Math.max(activeMap?.[id]?.lastReviewedAt ?? 0,
    map[id]?.lastReviewedAt ?? 0, firstSeen.get(id) ?? 0);

  const alphabetical = useMemo(() => {
    const compare = new Intl.Collator('en').compare;
    return [...(book?.entries ?? [])].sort((a, b) => compare(a.word, b.word));
  }, [book?.entries]);
  const list = useMemo(() => {
    if (!book) return [];
    const kw = deferredQuery.trim().toLowerCase();
    if (!kw && filter === 'all' && order === 'spelling') return alphabetical;
    return alphabetical.filter((e) => {
      if (kw) {
        const hit =
          e.word.toLowerCase().includes(kw) ||
          e.senses.some((s) => s.meaning.includes(kw)) ||
          e.examples.some((x) => x.zh.includes(kw));
        if (!hit) return false;
      }
      return filter === 'all' || studyStatus(e.id) === filter;
    }).sort((a, b) => order === 'recent' ? lastStudy(b.id) - lastStudy(a.id) : 0);
    // 排序和筛选共用同一份学习记录，日期分组才能与列表内容一致。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, alphabetical, deferredQuery, filter, order, activeMap, map, firstSeen]);
  const visible = useMemo(() => list.slice(0, visibleCount), [list, visibleCount]);
  const more = () => setVisibleCount((count) => Math.min(count + PAGE_SIZE, list.length));

  if (!book) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: t.text2 }}>词书不存在</Text>
      </View>
    );
  }

  /*
    内置词书不给改：它是随包发的，改了下次更新会被整本覆盖掉，用户的修改白费。
    所以加词/删词只对自建和导入进来的词书开放。
  */
  const editable = book.source !== 'builtin';
  /*
    错题本才有的红点：收进来了、但还没重刷过的词。
    重刷一遍之后 lastReviewedAt 会晚于收进来的时间，红点就没了 —— 但**词不删**，
    照样留在错题本里，什么时候想再刷都行。要删得手动删。
  */
  const isWrongBook = book.id === WRONG_BOOK_ID;
  const wrongAddedAt = book.wrongMeta?.addedAt ?? {};
  const wrongRedoneAt = book.wrongMeta?.redoneAt ?? {};

  /**
   * 把刚加进来、还没有释义的词补全。
   *
   * 加词时能命中内置词书的，已经直接复用完整词条了（见 bookStore.addEntries），
   * 走到这里的是本地真没有的 —— 那就调 AI 现生成，顺手把发音也缓存下来。
   *
   * **全程不阻塞**：没配 AI、没网、生成失败，词都照样留在词书里，
   * 大不了先用占位释义背。不能因为「补内容」失败就让用户白加一次词。
   */
  const synthesize = async (justAdded = 0) => {
    if (synthRunning.current) return;
    const fresh = useBooks.getState().books.find((b) => b.id === book.id);
    if (!fresh) return;
    /*
      要处理的是两类：完全空壳的、以及有内容但缺某几样的。
      （原来只挑了「空壳」那类，结果复用了内置词条、却恰好缺词根词缀的词
      一路被放过 —— 用户看到的还是残缺条目。）
    */
    const todo = fresh.entries.filter((e) => isPlaceholder(e) || missingFields(e).length > 0);
    if (!todo.length) {
      Alert.alert(justAdded ? `加进来 ${justAdded} 个` : '词条已齐全');
      return;
    }

    const ai = MANAGED_AI;
    synthRunning.current = true;
    setSynth({ text: '正在准备词条…', ratio: 0 });
    try {
      /*
        分两类办，别一律整条重造：
          · 完全是空壳（刚加进来的）→ 整条生成
          · 有内容、但缺某几样（比如复用了内置词条却没有词根词缀）→ **只补缺的**，
            已有的释义/例句/音标一个字不动。整条重造既费钱，又可能把本来写得挺好的内容改坏。
      */
      const blank = todo.filter(isPlaceholder);
      const partial = todo.filter((entry) => !isPlaceholder(entry));

      const gen: WordEntry[] = [];
      const failed: string[] = [];

      if (blank.length) {
        const r = await generateEntries(
          ai,
          blank.map((e) => e.word),
          fresh.level,
          (done, total) =>
            setSynth({ text: `正在生成词条 ${done}/${total}`, ratio: total ? done / total : 0 }),
        );
        for (const entry of r.entries) {
          if (ai.provider !== 'demo' && missingFields(entry).length) partial.push(entry);
          gen.push(entry);
        }
        failed.push(...r.failed);
      }

      if (partial.length) {
        const r = await fillEntryFields(ai, partial, fresh.level, (done, total) =>
          setSynth({ text: `正在补全词条 ${done}/${total}`, ratio: total ? done / total : 0 }),
        );
        gen.push(...r.filled);
        failed.push(...r.failed);
      }

      if (gen.length) {
        const byId = new Map(gen.map((e) => [e.id, e]));
        const now = useBooks.getState().books.find((b) => b.id === book.id) ?? fresh;
        await useBooks.getState().save({
          ...now,
          entries: now.entries.map((e) => byId.get(e.id) ?? e),
        });
      }

      // 顺手把发音备好：没内置音频的会现合成并缓存到本地，之后断网也有声
      if (gen.length) {
        setSynth({ text: '正在准备发音…', ratio: 0 });
        await prefetchWords(gen.map((e) => e.word), (done, total, w) => {
          setSynth({ text: `正在准备发音 ${done}/${total} · ${w}`, ratio: total ? done / total : 0 });
        }).catch(() => undefined);
      }

      setSynth(null);
      Alert.alert('词条已处理', failed.length ? `待补齐：${[...new Set(failed)].join('、')}` : `已更新 ${new Set(gen.map((entry) => entry.id)).size} 个词条`);
    } catch (e) {
      setSynth(null);
      Alert.alert(
        '合成没成功',
        `${(e as Error)?.message ?? '未知错误'}\n\n词已经加进词书了，先用占位释义也能背。`,
      );
    } finally {
      synthRunning.current = false;
    }
  };

  const doAdd = async () => {
    const text = draft.trim();
    if (!text) return;
    setBusy(true);
    let added = 0;
    try {
      // 复用导入那套解析：既认「一行一个词」的纯词表，也认带 ## 的完整词书格式
      const parsed = parseBookTxt(text, book.name);
      const incoming = parsed.kind === 'full' ? parsed.entries : wordsToEntries(parsed.words);
      if (!incoming.length) {
        Alert.alert('没读出词来', '检查一下内容。一行一个词或短语，也可以直接粘贴整份词书文件。');
        return;
      }
      added = await useBooks.getState().addEntries(book.id, incoming);
      setDraft('');
      setAddOpen(false); // 面板先收起来，合成进度显示在词表页上
    } catch (e) {
      Alert.alert('添加失败', (e as Error)?.message ?? '未知错误');
    } finally {
      setBusy(false);
    }

    if (added === 0) {
      Alert.alert('这些词本来就在里面', '重复的会自动跳过。');
      return;
    }
    // 加完接着合成，不用用户再点一次
    void synthesize(added);
  };

  const confirmRemove = (entry: WordEntry) => {
    Alert.alert('从词书里删掉？', `「${entry.word}」会从这本词书移除。已有的学习进度不受影响。`, [
      { text: '算了', style: 'cancel' },
      {
        text: '删掉',
        style: 'destructive',
        onPress: () => void useBooks.getState().removeEntry(book.id, entry.id),
      },
    ]);
  };

  return (
    <View style={{ flex: 1 }}>
      <PageHeader
        title={book.name}
        subtitle={`${book.entries.length} 词`}
        right={editable ? (
          <Pressable
            onPress={() => setAddOpen(true)}
            hitSlop={8}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: SPACE.xs,
              paddingHorizontal: SPACE.md,
              minHeight: 34,
              borderRadius: RADIUS.chip,
              backgroundColor: t.primaryWeak,
            }}
          >
            <Plus size={15} color={t.primary} />
            <Text style={{ fontSize: FONT_SIZE.small, fontWeight: '700', color: t.primary }}>加词</Text>
          </Pressable>
        ) : undefined}
      />

      <FlatList
        ref={listRef}
        style={{ flex: 1 }}
        data={visible}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        onScroll={(event) => {
          if (active) scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={100}
        contentContainerStyle={{ paddingHorizontal: SPACE.page, paddingBottom: SPACE.tap }}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        updateCellsBatchingPeriod={40}
        windowSize={7}
        onEndReached={() => { if (visibleCount < list.length) more(); }}
        onEndReachedThreshold={0.2}
        ListFooterComponent={visibleCount < list.length ? <PrimaryBtn label="加载更多单词" onPress={more} /> : null}
        // 长页头与词表共用滚动区，避免原生裁剪影响首屏之外的内容。
        removeClippedSubviews={false}
        ListHeaderComponent={
          <View style={{ marginBottom: SPACE.md }}>
            {/*
              分天词书：顶上排一条天数，点哪天就只背那天的词。
              标准词书（一天一单元那种）导入时会自动分好。
            */}
            {book.groups?.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginTop: 12 }}
                contentContainerStyle={{ gap: 8 }}
              >
                {book.groups.map((g) => (
                  <Pressable
                    key={g.name}
                    onPress={() => {
                      useBooks.getState().setCurrent(book.id);
                      void launchStudyWithSetup({ kind: 'learn', mode: 'daily', section: g.name, bookId: book.id, source: 'book' });
                    }}
                    style={({ pressed }) => ({
                      paddingHorizontal: 14,
                      paddingVertical: 10,
                      borderRadius: RADIUS.chip,
                      backgroundColor: pressed ? t.primaryWeak : t.surface,
                      borderWidth: 1,
                      borderColor: t.border,
                      minWidth: 76,
                    })}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '700', color: t.text }} numberOfLines={1}>
                      {g.name}
                    </Text>
                    <Text style={{ fontSize: 12, color: t.text3, marginTop: 2 }}>{g.wordIds.length} 词</Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}

            {/* 体检报告：这本书我还要背多久 */}
            {checkup && checkup.total > 0 ? (
              <Card style={{ padding: 14, marginTop: 12 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', letterSpacing: 1.2, color: t.text3 }}>这本书的体检</Text>
                <View style={{ flexDirection: 'row', marginTop: 10, gap: 6 }}>
                  {[
                    { n: checkup.mastered, label: '已掌握', c: t.success },
                    { n: Math.max(0, checkup.learned - checkup.mastered), label: '在学', c: t.primary },
                    { n: checkup.seenElsewhere, label: '别处学过', c: t.text2 },
                    { n: checkup.fresh, label: '全新', c: t.text },
                  ].map((x) => (
                    <View key={x.label} style={{ flex: 1, alignItems: 'center' }}>
                      <Text style={{ fontSize: 19, fontWeight: '800', color: x.c }}>{x.n}</Text>
                      <Text style={{ fontSize: 12, color: t.text3, marginTop: 2 }}>{x.label}</Text>
                    </View>
                  ))}
                </View>
                <Text style={{ fontSize: 13, color: t.text2, marginTop: 10, lineHeight: 19 }}>
                  {checkupLine(checkup)}
                </Text>
              </Card>
            ) : null}

            {hasMissingEntries && !synth && (
              <View style={{ marginTop: SPACE.md }}>
                <PrimaryBtn label="补齐词条" onPress={() => void synthesize()} />
              </View>
            )}

            {book.entries.length > 0 && (
              <View style={{ flexDirection: 'row', gap: SPACE.sm, marginTop: SPACE.md }}>
                <PrimaryBtn
                  label="双遍刷词"
                  icon={<Repeat2 size={17} color={t.onPrimary} />}
                  style={{ flex: 1 }}
                  onPress={() => nav.go('study', { mode: 'two-pass', bookId: book.id, source: 'book', k: Date.now() })}
                />
                <GhostBtn
                  label="跟算法过一遍"
                  style={{ flex: 1 }}
                  onPress={() => void launchStudyWithSetup({ kind: 'learn', mode: 'algo', bookId: book.id, source: 'book', passBookId: true })}
                />
              </View>
            )}

            {/* 加完词后自动合成词条/发音的进度。放在最显眼的位置，否则用户以为卡住了 */}
            {synth && (
              <View
                style={{
                  marginTop: 12,
                  padding: 12,
                  borderRadius: RADIUS.card,
                  backgroundColor: t.primaryWeak,
                }}
              >
                <Text style={{ fontSize: 13, color: t.primary, fontWeight: '600' }}>{synth.text}</Text>
                <ProgressBar ratio={synth.ratio} />
              </View>
            )}

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                backgroundColor: t.surface,
                borderRadius: RADIUS.card,
                paddingHorizontal: 14,
                marginTop: 12,
                minHeight: 46,
              }}
            >
              <Search size={17} color={t.text3} />
              <TextInput
                value={q}
                onChangeText={(value) => { setQ(value); setVisibleCount(PAGE_SIZE); }}
                placeholder="搜单词 / 中文释义"
                placeholderTextColor={t.text3}
                style={{ flex: 1, fontSize: 15, color: t.text, paddingVertical: 10 }}
                returnKeyType="search"
              />
              {q.length > 0 && (
                <>
                  <Pressable onPress={() => nav.go('assistant', { search: true, query: q })}>
                    <Text style={{ color: t.primary }}>AI 搜索</Text>
                  </Pressable>
                  <Pressable onPress={() => { setQ(''); setVisibleCount(PAGE_SIZE); }} hitSlop={8}><X size={16} color={t.text3} /></Pressable>
                </>
              )}
            </View>

            <Card style={{ marginTop: SPACE.md, padding: SPACE.sm, gap: SPACE.sm }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs }}>
              {FILTERS.map((f) => {
                const active = f.id === filter;
                return (
                  <Pressable
                    key={f.id}
                    onPress={() => { setFilter(f.id); setVisibleCount(PAGE_SIZE); }}
                    style={{
                      paddingHorizontal: 12,
                      minHeight: 34,
                      justifyContent: 'center',
                      borderRadius: RADIUS.chip,
                      backgroundColor: active ? t.primaryWeak : t.surface2,
                      borderWidth: 1,
                      borderColor: active ? t.primary : t.border,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '600', color: active ? t.primary : t.text2 }}>{f.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.sm, marginTop: SPACE.sm }}>
              <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>{list.length} 词</Text>
              <Pressable onPress={() => { setOrder(order === 'recent' ? 'spelling' : 'recent'); setVisibleCount(PAGE_SIZE); }}>
                <Text style={{ color: t.primary }}>{order === 'recent' ? '排序 · 时间' : '排序 · A–Z'}</Text>
              </Pressable>
              <Pressable onPress={() => setHideMeanings(!hideMeanings)}>
                <Text style={{ color: t.primary }}>{hideMeanings ? '显示释义' : '遮盖释义'}</Text>
              </Pressable>
              <Pressable onPress={() => { setEditingList(!editingList); setSelected([]); }}>
                <Text style={{ color: t.primary }}>{editingList ? '完成编辑' : '编辑'}</Text>
              </Pressable>
              {editingList && selected.length > 0 ? <Pressable onPress={() =>
                setAdding(book.entries.filter((entry) => selected.includes(entry.id)))}>
                <Text style={{ color: t.primary }}>加入词书（{selected.length}）</Text>
              </Pressable> : null}
            </View>
            </Card>
          </View>
        }
        ListEmptyComponent={
          <View style={{ alignItems: 'center', marginTop: SPACE.lg }}>
            <EmptySearchIllustration size={150} />
            <Text style={{ color: t.text2, fontSize: 14, marginTop: SPACE.xs }}>没有找到匹配的单词</Text>
          </View>
        }
        renderItem={({ item, index }) => {
          const stamp = lastStudy(item.id);
          const date = stamp ? dayKey(stamp) : '未学';
          const previousStamp = index > 0 ? lastStudy(list[index - 1].id) : null;
          const previousDate = previousStamp === null ? null : previousStamp ? dayKey(previousStamp) : '未学';
          return <View>
            {order === 'recent' && filter !== 'new' && date !== previousDate ? (
              <Text style={{ color: t.text2, fontSize: FONT_SIZE.small, marginVertical: SPACE.sm }}>{date}</Text>
            ) : null}
            <WordRow
            key={hideMeanings ? 'covered' : 'open'}
            entry={item}
            status={studyStatus(item.id)}
            hideMeaning={hideMeanings}
            chosen={editingList ? selected.includes(item.id) : undefined}
            onAdd={() => setAdding([item])}
            pending={isWrongBook && (wrongRedoneAt[item.id] ?? 0) < (wrongAddedAt[item.id] ?? 0)}
            canDelete={editable && !editingList}
            onDelete={() => confirmRemove(item)}
            onPress={() => editingList
              ? setSelected((old) => old.includes(item.id) ? old.filter((id) => id !== item.id) : [...old, item.id])
              : nav.go('detail', { wordId: item.id, bookId: book.id, studyLevel: book.level })}
            />
          </View>;
        }}
      />

      <AddToBookSheet entry={null} entries={adding} visible={adding.length > 0}
        onClose={() => setAdding([])} onDone={(message) => Alert.alert(message)} />
      <Sheet visible={addOpen} onClose={() => setAddOpen(false)} maxHeightRatio={0.85}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
          <Text style={{ flex: 1, fontSize: 17, fontWeight: '800', color: t.text }} numberOfLines={1}>
            往「{book.name}」里加词
          </Text>
          <Pressable onPress={() => setAddOpen(false)} hitSlop={8} style={{ padding: 6 }}>
            <X size={18} color={t.text3} />
          </Pressable>
        </View>

        <View style={{ backgroundColor: t.surface2, borderRadius: RADIUS.card, padding: 12 }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            multiline
            /*
              打开面板就聚焦。加词天生是为了输入，少一步「先点一下输入框」；
              同时也绕开了「点输入框那一下可能被弹层的触摸处理吃掉」这类问题。
            */
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={'一行一个词或短语，比如：\ntake off 起飞\nlook after 照顾\n\n也可以直接粘贴整份词书文件'}
            placeholderTextColor={t.text3}
            style={{ minHeight: 150, fontSize: 15, lineHeight: 22, color: t.text, textAlignVertical: 'top' }}
          />
        </View>

        <Text style={{ fontSize: 12, color: t.text3, marginTop: 10, lineHeight: 18 }}>
          只写词也行，释义之后再补。词书里已经有的会自动跳过。
        </Text>

        <PrimaryBtn
          label={busy ? '添加中…' : '添加'}
          style={{ marginTop: 14 }}
          onPress={() => void doAdd()}
        />
      </Sheet>
    </View>
  );
}

/** 占位词条：加词时先给个壳，等「本地复用」或「AI 合成」来填 */
const PLACEHOLDER = '(待生成释义)';
function isPlaceholder(e: WordEntry): boolean {
  const first = e.senses?.[0];
  return !first?.meaning || first.meaning === PLACEHOLDER;
}

function WordRow({
  entry,
  status,
  hideMeaning,
  chosen,
  onAdd,
  pending,
  canDelete,
  onDelete,
  onPress,
}: {
  entry: WordEntry;
  status: 'new' | 'learning' | 'mastered';
  hideMeaning: boolean;
  chosen?: boolean;
  onAdd: () => void;
  /** 错题本里「还没重刷过」——词名前挂个红点 */
  pending?: boolean;
  canDelete: boolean;
  onDelete: () => void;
  onPress: () => void;
}) {
  const t = useTheme();
  const [revealed, setRevealed] = useState(false);
  const canToggle = chosen === undefined && hideMeaning;
  const covered = canToggle && !revealed;
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) => chosen === undefined &&
      gesture.dx < -SPACE.md && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
    onPanResponderRelease: (_, gesture) => { if (gesture.dx < -SPACE.lg) onAdd(); },
  }), [chosen, onAdd]);
  const label = status === 'mastered' ? '已掌握' : status === 'learning' ? '学习中' : '未学';
  const color = status === 'mastered' ? t.success : status === 'learning' ? t.primary : t.text3;
  const bg = status === 'mastered' ? t.successWeak : status === 'learning' ? t.primaryWeak : t.surface2;
  return (
    <View {...swipe.panHandlers}>
      <Pressable onPress={onPress}
        onLongPress={chosen === undefined ? onAdd : undefined}
        accessibilityState={chosen === undefined ? undefined : { selected: chosen }}>
        <Card style={{ marginBottom: 8, padding: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {pending && (
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: t.danger }} />
                )}
                <Text style={{ fontSize: 17, fontWeight: '700', color: t.text }}>{entry.word}</Text>
              </View>
              {canToggle ? (
                <Pressable accessibilityRole="button" accessibilityLabel={covered ? '显示释义' : '遮盖释义'}
                  onPress={() => setRevealed((shown) => !shown)}
                  style={{ padding: SPACE.xs, borderRadius: RADIUS.chip, backgroundColor: t.surface2 }}>
                  <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }} numberOfLines={1}>
                    {covered ? '点按显示释义' : entry.senses.map((item) => item.pos + item.meaning).join('；')}
                  </Text>
                </Pressable>
              ) : <Text style={{ fontSize: 13, color: t.text2, marginTop: 4 }} numberOfLines={1}>
                {entry.senses.map((item) => item.pos + item.meaning).join('；')}
              </Text>}
            </View>
            <Tag text={chosen === undefined ? label : chosen ? '已选' : '选择'} color={color} bg={bg} />
            {/* 能改的词书给个删除入口；内置词书只读，维持原来的箭头 */}
            {canDelete ? (
              <Pressable onPress={onDelete} hitSlop={12} style={{ padding: 2 }}>
                <Trash2 size={17} color={t.text3} />
              </Pressable>
            ) : (
              <ChevronRight size={17} color={t.text3} />
            )}
          </View>
        </Card>
      </Pressable>
    </View>
  );
}
