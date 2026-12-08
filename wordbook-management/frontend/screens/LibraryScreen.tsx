/** 词书库：管理词书——分组、添加、切换、重命名、删除 */
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  BookOpen,
  ChevronRight,
  CircleAlert,
  Download,
  FolderPlus,
  Layers,
  MoreVertical,
  Pencil,
  Plus,
  Sparkles,
  Trash,
} from 'lucide-react-native';
import { Card, PrimaryBtn, ScreenHeader, Sheet, Tag, Toast } from '../components/ui';
import { BookActionSheet, GroupActionSheet } from '../components/BookSheets';
import { launchStudyWithSetup } from '../components/FirstStudySetupSheet';
import { useBooks, useCurrentBook, WRONG_BOOK_ID } from '../stores/bookStore';
import { useProgress } from '../stores/progressStore';
import { useSettings } from '../stores/settingsStore';
import { useNav } from '../nav';
import { useTheme } from '../themeCtx';
import { FONT_SIZE, RADIUS, SPACE } from '../theme';
import { hasOfficialAudioUpdate, isExtraBook, OFFICIAL_BOOKS } from '../services/officialBooks';
import { listExtraBooks, type ExtraBook } from '../services/officialBooks';
import { now } from '../utils/date';
import type { BookGroup, WordBook, WordEntry } from '../types';

type DownloadableBook = (typeof OFFICIAL_BOOKS)[number];

export function LibraryScreen() {
  const t = useTheme();
  const nav = useNav();
  const books = useBooks((s) => s.books);
  const groups = useBooks((s) => s.groups);
  const current = useCurrentBook();
  const createGroup = useBooks((s) => s.createGroup);
  const firstSeen = useProgress((s) => s.firstSeen);
  const isCram = useSettings((s) => s.studyMethod !== 'two-pass' && s.algorithm === 'cram');
  const studyLevel = useSettings((s) => s.studyLevel);

  const transfer = useBooks((s) => s.bookTransfer);
  const downloadBook = useBooks((s) => s.downloadBook);
  const [actionBook, setActionBook] = useState<WordBook | null>(null);
  const [groupAction, setGroupAction] = useState<BookGroup | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupSheet, setGroupSheet] = useState(false);
  const [toast, setToast] = useState('');
  const [extra, setExtra] = useState<ExtraBook[]>([]);
  const [extraTransfer, setExtraTransfer] = useState<{ id: string; progress: number } | null>(null);
  React.useEffect(() => {
    let active = true;
    void useProgress.getState().loadLearningHistory();
    void listExtraBooks().then((rows) => { if (active) setExtra(rows); });
    return () => { active = false; };
  }, []);

  const flash = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 2200);
  };

  const learnedOf = (book: WordBook) => book.wordIds.reduce((count, id) => count + Number(firstSeen.has(id)), 0);

  const sections = useMemo(() => {
    const out: { id: string | null; name: string; books: WordBook[] }[] = [];
    const ungrouped = books.filter((book) => !book.groupId);
    if (ungrouped.length) out.push({ id: null, name: '未分组', books: ungrouped });
    for (const group of groups) {
      out.push({ id: group.id, name: group.name, books: books.filter((book) => book.groupId === group.id) });
    }
    return out;
  }, [books, groups]);

  const availableExtra = extra.filter((spec) => !books.some(({ id }) => spec.id === id));
  const installedExtra = books.filter((book) => isExtraBook(book.id));

  const confirmDownload = (spec: DownloadableBook) => {
    const size = (spec.size / 1e6).toFixed(1);
    const updating = hasOfficialAudioUpdate(spec.id);
    Alert.alert(updating ? `更新${spec.name}发音？` : `下载${spec.name}？`,
      updating ? `${size} MB，更新后保留学习记录。` : `${size} MB，含离线发音。`, [
      { text: '取消', style: 'cancel' },
      { text: '下载', onPress: () => {
        void downloadBook(spec.id).then((done) => {
          if (done) flash(updating ? '离线发音已更新' : `${spec.name}已下载`);
        }).catch((error: unknown) => {
          flash(error instanceof Error && error.message.includes('校验') ? error.message : '下载中断，点词书可重试');
        });
      } },
    ], { cancelable: true });
  };

  /*
    错题本是一本**真实的词书**：存在 books 里、落了盘、能像自建词书那样手动加词删词。
    答错时由 studyStore 自动往里收（见 bookStore.collectWrong）。
  */
  const wrongBook = books.find((b) => b.id === WRONG_BOOK_ID) ?? null;

  /**
   * 「收进来了、但还没重刷过」的错词有几个。
   * 卡片上那个红色提示看的就是它——重刷过（lastReviewedAt 晚于收进来的时间）就不再算数，
   * 但**词本身不删**，还留在错题本里。
   */
  const pendingEntries = wrongBook?.entries.filter((entry) => {
    const added = wrongBook.wrongMeta?.addedAt[entry.id] ?? 0;
    const done = wrongBook.wrongMeta?.redoneAt?.[entry.id] ?? 0;
    return done < added;
  }) ?? [];
  const pendingWrong = pendingEntries.length;

  /** 重刷用哪个模式：默认速刷，用户也能改成跟着记忆算法走 */
  const wrongMode = wrongBook?.wrongMeta?.mode ?? 'cram';
  const setWrongMode = (m: 'cram' | 'rush') => {
    if (!wrongBook) return;
    void useBooks.getState().save({
      ...wrongBook,
      wrongMeta: { addedAt: {}, ...wrongBook.wrongMeta, mode: m },
    });
  };

  const reviewWrong = () => {
    if (!wrongBook) return;
    // 塞成临时词书再进学习页，这样背完自动清掉，不会赖在 current() 上影响首页
    useBooks.getState().setEphemeral({ ...wrongBook, entries: pendingEntries,
      wordIds: pendingEntries.map((entry) => entry.id), ephemeral: true });
    nav.go('study', { mode: wrongMode, source: 'wrongBook', k: now() });
  };

  const create = async () => {
    if (!groupName.trim()) return flash('分组名不能为空');
    await createGroup(groupName);
    setGroupName('');
    setGroupSheet(false);
    flash('分组已创建');
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: SPACE.page, paddingTop: 16, paddingBottom: 130 }} keyboardShouldPersistTaps="handled">
        {/*
          按钮原来写「添加」——但点下去只会进导入页，用户以为还有别的添加方式，
          在词书库里找半天。改成「导入」，和设置里那一处同名。
        */}
        <ScreenHeader
          title="词书库"
          subtitle={`${sections.reduce((count, section) => count + section.books.length, 0)} 本词书 · ${groups.length} 个分组`}
          right={
            <Pressable
              onPress={() => nav.go('import')}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACE.xs,
                paddingHorizontal: SPACE.md,
                minHeight: 36,
                borderRadius: RADIUS.btn,
                backgroundColor: t.primary,
              }}
            >
              <Plus size={15} color={t.onPrimary} />
              <Text style={{ fontSize: FONT_SIZE.small, fontWeight: '700', color: t.onPrimary }}>导入</Text>
            </Pressable>
          }
        />

        {/* 当前词书 */}
        <Card style={{ marginTop: 16, padding: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View
              style={{
                width: 42,
                height: 42,
                borderRadius: RADIUS.card,
                backgroundColor: t.primaryWeak,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Layers size={20} color={t.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 12, color: t.text3 }}>正在学</Text>
              <Text style={{ fontSize: 16, fontWeight: '700', color: t.text, marginTop: 2 }}>{current.name}</Text>
              <Text style={{ fontSize: 12, color: t.text2, marginTop: 4 }}>
                {current.entries.length} 词 · 已学 {learnedOf(current)}
              </Text>
            </View>
            <Pressable
              onPress={() => nav.go('bookWords', { bookId: current.id })}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, minHeight: 36 }}
            >
              <Text style={{ fontSize: 13, color: t.primary, fontWeight: '600' }}>看单词</Text>
              <ChevronRight size={15} color={t.primary} />
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <PrimaryBtn
              label={isCram ? '单次过一遍' : '开始学习'}
              style={{ flex: 1, minHeight: 46 }}
              onPress={() => void launchStudyWithSetup({ kind: 'learn', mode: isCram ? 'cram' : 'daily', source: 'book' })}
            />
          </View>
        </Card>

        {/*
          错题本提示卡：答错的词自动收进来，攒着能单独重刷。

          **只有还有没重刷的错词时才出现**——全刷完了就把它收起来，别占地方。
          收起来的只是这张提示卡，错题本本身（那本真实的词书）还在「我的词书」里，
          想再刷随时进得去，词一个也没删。
        */}
        {wrongBook && pendingWrong > 0 && (
          <Card
            style={{
              marginTop: 12,
              padding: 16,
              borderWidth: 1.5,
              borderColor: t.danger,
              backgroundColor: t.dangerWeak,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: RADIUS.card,
                  backgroundColor: t.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <CircleAlert size={20} color={t.danger} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 12, color: t.text3 }}>错题本</Text>
                <Text style={{ fontSize: 16, fontWeight: '700', color: t.text, marginTop: 2 }}>
                  {pendingWrong} 个还没重刷
                </Text>
              </View>
            </View>

            {/* 重刷模式：默认速刷，也能改成跟着记忆算法走 */}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              {(
                [
                  ['cram', '速刷一遍'],
                  ['rush', '跟着算法'],
                ] as const
              ).map(([id, label]) => {
                const on = wrongMode === id;
                return (
                  <Pressable
                    key={id}
                    onPress={() => setWrongMode(id)}
                    style={{
                      paddingHorizontal: 12,
                      minHeight: 32,
                      justifyContent: 'center',
                      borderRadius: RADIUS.chip,
                      backgroundColor: on ? t.primaryWeak : 'transparent',
                      borderWidth: 1,
                      borderColor: on ? t.primary : t.border,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '600', color: on ? t.primary : t.text2 }}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <PrimaryBtn label="重刷错题" style={{ marginTop: 10, minHeight: 46 }} onPress={reviewWrong} />
          </Card>
        )}

        {/* 分组管理 */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 22, marginBottom: 8 }}>
          <Text style={{ fontSize: 12, fontWeight: '700', letterSpacing: 1.4, color: t.text3 }}>我的词书</Text>
          <Pressable onPress={() => setGroupSheet(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <FolderPlus size={14} color={t.primary} />
            <Text style={{ fontSize: 13, color: t.primary, fontWeight: '600' }}>新建分组</Text>
          </Pressable>
        </View>

        {sections.map((sec) => (
          <View key={sec.id ?? 'none'} style={{ marginBottom: 14 }}>
            <Pressable
              disabled={sec.id === null}
              onPress={() => {
                const g = groups.find((x) => x.id === sec.id);
                if (g) setGroupAction(g);
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8, minHeight: 30 }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: t.text2 }}>{sec.name}</Text>
              <Text style={{ fontSize: 12, color: t.text3 }}>{sec.books.length} 本</Text>
              {sec.id !== null && <Pencil size={12} color={t.text3} />}
            </Pressable>
            {sec.books.length === 0 && (
              <Text style={{ fontSize: 13, color: t.text3, marginBottom: 6 }}>这个分组还是空的</Text>
            )}
            {sec.books.map((b) => {
              const total = b.entries.length;
              const learned = learnedOf(b);
              const pct = total ? Math.round((learned / total) * 100) : 0;
              const job = transfer?.id === b.id ? transfer : null;
              const status = job ? job.installing ? '正在安装发音…' : `更新发音 ${Math.floor(job.ratio * 100)}%`
                : hasOfficialAudioUpdate(b.id) ? '可更新发音' : '';
              return <BookCard key={b.id} book={b} active={b.id === current.id} busy={Boolean(job)}
                detail={`${total} 词 · 已学 ${learned}（${pct}%）${status ? ` · ${status}` : ''}`}
                onPress={() => setActionBook(b)} onLongPress={() => setActionBook(b)} />;
            })}
          </View>
        ))}
        {(
          <Card style={{ marginTop: SPACE.md, padding: SPACE.md, gap: SPACE.sm }}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: FONT_SIZE.bodyLg }}>扩展词书</Text>
            {OFFICIAL_BOOKS.map((spec) => {
              const installed = books.find((row) => row.id === spec.id);
              const job = transfer?.id === spec.id ? transfer : null;
              return <Pressable key={spec.id}
                disabled={Boolean(transfer) && !installed}
                onPress={() => installed ? setActionBook(installed) : confirmDownload(spec)}
                style={{ flexDirection: 'row', alignItems: 'center', minHeight: SPACE.tap, gap: SPACE.sm }}>
                {installed ? <BookOpen size={FONT_SIZE.title} color={t.primary} /> : <Download size={FONT_SIZE.title} color={t.primary} />}
                <Text style={{ flex: 1, color: t.text }}>{spec.name} · {spec.count} 词</Text>
                <Text style={{ color: t.text2 }}>{job ? `${Math.round(job.ratio * 100)}%` : installed ? '已下载' : '下载'}</Text>
              </Pressable>;
            })}
            {installedExtra.map((book) => <Pressable key={book.id}
              onPress={() => setActionBook(book)} accessibilityRole="button"
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: SPACE.tap, gap: SPACE.sm }}>
              <BookOpen size={FONT_SIZE.title} color={t.primary} />
              <Text style={{ flex: 1, color: t.text }}>{book.name} · {book.entries.length} 词</Text>
              <Text style={{ color: t.text2 }}>已下载</Text>
            </Pressable>)}
            {availableExtra.map((spec) => (
              <Pressable key={spec.id} disabled={extraTransfer !== null} onPress={() => Alert.alert(
                `下载${spec.name}？`, `${spec.count} 条 · ${(spec.size / 1e6).toFixed(2)} MB`, [
                  { text: '取消', style: 'cancel' },
                  { text: '下载', onPress: () => {
                    setExtraTransfer({ id: spec.id, progress: 0 });
                    void useBooks.getState().downloadExtraBook(spec, (progress) => setExtraTransfer({ id: spec.id, progress }))
                      .then(() => flash(`${spec.name}已下载`)).catch(() => flash('下载中断，可再次点击继续'))
                      .finally(() => setExtraTransfer(null));
                  } },
                ])} style={{ flexDirection: 'row', alignItems: 'center', minHeight: SPACE.tap, gap: SPACE.sm }}>
                <Download size={FONT_SIZE.title} color={t.primary} />
                <Text style={{ flex: 1, color: t.text }}>{spec.name} · {spec.count} 条</Text>
                {extraTransfer?.id === spec.id ? <Text style={{ color: t.primary }}>{Math.round(extraTransfer.progress * 100)}%</Text> : null}
              </Pressable>
            ))}
          </Card>
        )}

        <View style={{ alignItems: 'center', paddingVertical: 8 }}>
          <Text style={{ fontSize: 12, color: t.text3, textAlign: 'center', lineHeight: 17 }}>
            点词书可切换 / 重命名 / 移动分组 / 删除 / 导出{'\n'}
            点分组名可重命名或删除分组
          </Text>
        </View>
      </ScrollView>

      <BookActionSheet book={actionBook} onClose={() => setActionBook(null)} onDone={(m) => flash(m)}
        onUpdateAudio={actionBook && hasOfficialAudioUpdate(actionBook.id) && !transfer ? () => {
          const spec = OFFICIAL_BOOKS.find((b) => b.id === actionBook.id);
          setActionBook(null);
          if (spec) confirmDownload(spec);
        } : undefined} />
      <GroupActionSheet
        group={groupAction}
        bookCount={groupAction ? books.filter((b) => b.groupId === groupAction.id).length : 0}
        onClose={() => setGroupAction(null)}
        onDone={(m) => flash(m)}
      />

      <Sheet visible={groupSheet} onClose={() => setGroupSheet(false)} maxHeightRatio={0.6}>
        <Text style={{ fontSize: 17, fontWeight: '800', color: t.text, marginBottom: 12 }}>新建分组</Text>
        <TextInput
          value={groupName}
          onChangeText={setGroupName}
          returnKeyType="done"
          onSubmitEditing={() => void create()}
          placeholder="例如：四级词汇 / 课本 / 考前突击"
          placeholderTextColor={t.text3}
          style={{
            backgroundColor: t.surface2,
            borderRadius: RADIUS.chip,
            paddingHorizontal: 12,
            paddingVertical: 12,
            color: t.text,
            fontSize: 15,
          }}
        />
        <PrimaryBtn
          label="创建"
          style={{ marginTop: 14 }}
          onPress={() => void create()}
        />
      </Sheet>

      <Toast text={toast} />
    </View>
  );
}

function BookCard({
  book,
  active = false,
  detail,
  download = false,
  busy = false,
  disabled = false,
  onPress,
  onLongPress,
}: {
  book: Pick<WordBook, 'name' | 'source' | 'grade'>;
  active?: boolean;
  detail: string;
  download?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 14,
        marginBottom: 8,
        borderRadius: RADIUS.card,
        borderWidth: 1.5,
        borderColor: active ? t.primary : t.border,
        backgroundColor: t.surface,
      }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: RADIUS.chip,
          backgroundColor: active ? t.primary : t.surface2,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {book.source === 'ai' ? (
          <Sparkles size={18} color={active ? t.onPrimary : t.text2} />
        ) : (
          <BookOpen size={18} color={active ? t.onPrimary : t.text2} />
        )}
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: t.text }} numberOfLines={1}>
            {book.name}
          </Text>
          {book.grade && <Tag text={book.grade} bg={t.surface2} color={t.text2} />}
        </View>
        <Text style={{ fontSize: 12, color: t.text2, marginTop: 4 }}>
          {detail}
        </Text>
      </View>
      {download ? <Download size={FONT_SIZE.title} color={disabled ? t.text3 : t.primary} />
        : <MoreVertical size={FONT_SIZE.title} color={t.text3} />}
    </Pressable>
  );
}
