/** 词书和分组的操作弹层 */
import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  Check,
  FileDown,
  FolderInput,
  ListChecks,
  Pencil,
  Repeat2,
  Trash,
  Zap,
  Volume2,
  X,
} from 'lucide-react-native';
import { PrimaryBtn, ProgressBar, Sheet } from './ui';
import { launchStudyWithSetup } from './FirstStudySetupSheet';
import { useBooks } from '../stores/bookStore';
import { useProgress } from '../stores/progressStore';
import { useSettings } from '../stores/settingsStore';
import { prefetchWords } from '../services/audio';
import { exportBook } from '../services/bookTxt';
import { isOfficialBook } from '../services/officialBooks';
import { useNav } from '../nav';
import { useTheme } from '../themeCtx';
import { RADIUS, SPACE } from '../theme';
import type { BookGroup, WordBook } from '../types';

// ---------------------------------------------------------------- 单本操作

export function BookActionSheet({
  book,
  onClose,
  onDone,
  onUpdateAudio,
}: {
  book: WordBook | null;
  onClose: () => void;
  onDone: (msg: string) => void;
  onUpdateAudio?: () => void;
}) {
  const t = useTheme();
  const nav = useNav();
  const groups = useBooks((s) => s.groups);
  const setCurrent = useBooks((s) => s.setCurrent);
  const remove = useBooks((s) => s.remove);
  const rename = useBooks((s) => s.rename);
  const moveToGroup = useBooks((s) => s.moveToGroup);
  const learnedMap = useProgress((s) => s.map);
  const [mode, setMode] = useState<'menu' | 'rename' | 'group' | 'audio'>('menu');
  const [name, setName] = useState('');
  const [newGroup, setNewGroup] = useState('');
  const [audioBusy, setAudioBusy] = useState(false);
  const [audioPct, setAudioPct] = useState(0);
  const [audioMsg, setAudioMsg] = useState('');

  const close = () => {
    setMode('menu');
    setName('');
    setNewGroup('');
    setAudioMsg('');
    setAudioPct(0);
    onClose();
  };

  /** 把这本词书里缺的发音补齐（有接口就合成并缓存，没有就走系统语音） */
  const runAudio = async (b: WordBook) => {
    setAudioBusy(true);
    setAudioPct(0);
    setAudioMsg('正在检查发音…');
    try {
      const r = await prefetchWords(b.entries.map((e) => e.word), (done, total, w) => {
        setAudioPct(total > 0 ? done / total : 1);
        setAudioMsg(`正在准备发音 ${done}/${total} · ${w}`);
      });
      setAudioMsg(r.note);
    } catch (e) {
      setAudioMsg(`发音准备失败：${(e as Error).message}`);
    } finally {
      setAudioBusy(false);
    }
  };

  if (!book) return <Sheet visible={false} onClose={close}>{null}</Sheet>;

  const downloaded = isOfficialBook(book.id);
  const learned = book.entries.filter((e) => (learnedMap[e.id]?.repetitions ?? 0) > 0).length;

  return (
    <Sheet visible={!!book} onClose={close} maxHeightRatio={0.85} heightRatio={mode === 'menu' ? 0.85 : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 17, fontWeight: '800', color: t.text }} numberOfLines={1}>
            {book.name}
          </Text>
          <Text style={{ fontSize: 12, color: t.text2, marginTop: 4 }}>
            {book.entries.length} 词 · 已学 {learned}
            {book.groupId ? ` · ${groups.find((g) => g.id === book.groupId)?.name ?? ''}` : ' · 未分组'}
          </Text>
        </View>
        <Pressable onPress={close} hitSlop={8}>
          <X size={18} color={t.text3} />
        </Pressable>
      </View>

      {mode === 'menu' && (
        // 固定面板高度让菜单有独立的滚动区，小屏也能划到最后一项。
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: SPACE.tap }}
          keyboardShouldPersistTaps="handled"
        >
          <MenuRow
            icon={<BookOpenIcon color={t.primary} />}
            title="设为正在学"
            desc="首页和学习都会用这本词书"
            onPress={() => {
              setCurrent(book.id);
              close();
              onDone('已切换词书');
            }}
          />
          <MenuRow
            icon={<ListChecks size={18} color={t.text2} />}
            title="浏览这本词的单词"
            onPress={() => {
              close();
              nav.go('bookWords', { bookId: book.id });
            }}
          />
          {/*
            整本过一遍：把这本书从第一个词刷到最后一个。
            走临时词书那条路 —— 刷完自动收尾，不会赖在「正在学」上影响首页。
            两种刷法：速刷不碰复习进度，跟算法走会正常更新复习排期。
          */}
          <MenuRow
            icon={<Zap size={18} color={t.primary} />}
            title="整本速刷一遍"
            onPress={() => {
              close();
              useBooks.getState().setEphemeral({ ...book, ephemeral: true });
              nav.switchTab('home');
              nav.go('study', { mode: 'cram', source: 'book', k: Date.now() });
            }}
          />
          <MenuRow
            icon={<Repeat2 size={18} color={t.primary} />}
            title="双遍刷词"
            desc="先英选汉再英写汉，错词自动进下一轮"
            onPress={() => {
              close();
              nav.go('study', { mode: 'two-pass', bookId: book.id, source: 'book', k: Date.now() });
            }}
          />
          <MenuRow
            icon={<Repeat2 size={18} color={t.text2} />}
            title="跟算法过一遍"
            onPress={() => {
              close();
              if (useSettings.getState().studyMethod === 'two-pass') {
                void launchStudyWithSetup({ kind: 'learn', mode: 'algo', bookId: book.id, source: 'book', passBookId: true });
                return;
              }
              useBooks.getState().setEphemeral({ ...book, ephemeral: true });
              nav.switchTab('home');
              void launchStudyWithSetup({ kind: 'learn', mode: 'algo', bookId: book.id, source: 'book' });
            }}
          />
          {!downloaded && <MenuRow
            icon={<FolderInput size={18} color={t.text2} />}
            title="移动到分组"
            desc={groups.length === 0 ? '还没有分组，可以现场新建一个' : `共 ${groups.length} 个分组`}
            onPress={() => setMode('group')}
          />}
          <MenuRow
            icon={<FileDown size={18} color={t.text2} />}
            title="导出为 txt"
            desc="导出成纯文本，可以备份、发给别人或导回本 App"
            onPress={async () => {
              const r = await exportBook(book);
              close();
              onDone(r.message);
            }}
          />
          {!downloaded && <MenuRow
            icon={<Volume2 size={18} color={t.text2} />}
            title="补齐发音"
            desc="把这本词书里还没发音的词生成好并缓存到本地"
            onPress={() => setMode('audio')}
          />}
          {onUpdateAudio && <MenuRow icon={<Volume2 size={18} color={t.primary} />} title="更新发音" onPress={onUpdateAudio} />}
          {!downloaded && <MenuRow
            icon={<Pencil size={18} color={t.text2} />}
            title="重命名"
            onPress={() => {
              setName(book.name);
              setMode('rename');
            }}
          />}
          {downloaded && <MenuRow icon={<Trash size={18} color={t.danger} />} title="移除下载" danger
            onPress={() => Alert.alert('移除下载', '移除词书和离线发音，学习记录会保留。', [
              { text: '取消', style: 'cancel' },
              { text: '移除', style: 'destructive', onPress: () => {
                void remove(book.id).then(() => { close(); onDone('已移除下载'); }).catch(() => onDone('移除失败，请重试'));
              } },
            ])} />}
          {book.source !== 'builtin' && !downloaded && (
            <MenuRow
              icon={<Trash size={18} color={t.danger} />}
              title="删除这本词书"
              desc="连同它的学习进度一起删除，不可恢复"
              danger
              onPress={() =>
                Alert.alert(
                  '确认永久删除词书？',
                  `确定要永久删除「${book.name}」吗？\n\n该词书共 ${book.entries.length} 词（已学 ${learned} 词），删除后将连同它的学习进度一起清除且无法恢复。`,
                  [
                    { text: '取消', style: 'cancel' },
                    {
                      text: '永久删除',
                      style: 'destructive',
                      onPress: () => {
                        void remove(book.id)
                          .then(() => {
                            close();
                            onDone('词书已永久删除');
                          })
                          .catch(() => onDone('删除失败，请重试'));
                      },
                    },
                  ],
                  { cancelable: true },
                )
              }
            />
          )}
        </ScrollView>
      )}

      {mode === 'audio' && (
        <>
          <Text style={{ fontSize: 13, color: t.text2, marginBottom: 12, lineHeight: 19 }}>
            内置词书自带发音；导入的词书里没有音频的词，配了语音合成接口就现合成并缓存到本地，
            没配则朗读时用系统语音实时读（系统语音没法存成文件）。
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {audioBusy && <ActivityIndicator color={t.primary} size="small" />}
            <Text style={{ flex: 1, fontSize: 13, color: t.text2 }}>{audioMsg || '点下面的按钮开始'}</Text>
            {audioBusy && (
              <Text style={{ fontSize: 13, fontWeight: '700', color: t.primary }}>
                {Math.round(audioPct * 100)}%
              </Text>
            )}
          </View>
          {audioBusy && <ProgressBar ratio={audioPct} />}
          <PrimaryBtn
            label={audioBusy ? '正在生成…' : '开始补齐发音'}
            disabled={audioBusy}
            style={{ marginTop: 14 }}
            onPress={() => void runAudio(book)}
          />
          <Pressable onPress={close} style={{ alignItems: 'center', paddingVertical: 12 }}>
            <Text style={{ fontSize: 14, color: t.text2 }}>完成</Text>
          </Pressable>
        </>
      )}

      {mode === 'rename' && (
        <>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="词书名称"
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
            label="保存名称"
            style={{ marginTop: 12 }}
            onPress={async () => {
              if (!name.trim()) return;
              await rename(book.id, name.trim());
              close();
              onDone('已重命名');
            }}
          />
        </>
      )}

      {mode === 'group' && (
        <>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
            <TextInput
              value={newGroup}
              onChangeText={setNewGroup}
              placeholder="新建分组名"
              placeholderTextColor={t.text3}
              style={{
                flex: 1,
                backgroundColor: t.surface2,
                borderRadius: RADIUS.chip,
                paddingHorizontal: 12,
                paddingVertical: 10,
                color: t.text,
                fontSize: 14,
              }}
            />
            <Pressable
              onPress={async () => {
                if (!newGroup.trim()) return;
                const g = await useBooks.getState().createGroup(newGroup.trim());
                await moveToGroup(book.id, g.id);
                setNewGroup('');
                close();
                onDone(`已移动到「${g.name}」`);
              }}
              style={{
                paddingHorizontal: 14,
                minHeight: 42,
                borderRadius: RADIUS.chip,
                backgroundColor: t.primary,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 14, fontWeight: '700', color: t.onPrimary }}>新建并移入</Text>
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 300 }}>
            <GroupOption
              label="未分组"
              active={!book.groupId}
              onPress={async () => {
                await moveToGroup(book.id, null);
                close();
                onDone('已移出分组');
              }}
            />
            {groups.map((g) => (
              <GroupOption
                key={g.id}
                label={g.name}
                active={book.groupId === g.id}
                onPress={async () => {
                  await moveToGroup(book.id, g.id);
                  close();
                  onDone(`已移动到「${g.name}」`);
                }}
              />
            ))}
          </ScrollView>
        </>
      )}
    </Sheet>
  );
}

function BookOpenIcon({ color }: { color: string }) {
  return <ListChecks size={18} color={color} />;
}

// ---------------------------------------------------------------- 分组操作

/**
 * 分组（文件夹）的重命名与删除。
 * 删除分组**不会删词书**，组里的书会退回「未分组」。
 */
export function GroupActionSheet({
  group,
  bookCount,
  onClose,
  onDone,
}: {
  group: BookGroup | null;
  bookCount: number;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const t = useTheme();
  const renameGroup = useBooks((s) => s.renameGroup);
  const deleteGroup = useBooks((s) => s.deleteGroup);
  const [mode, setMode] = useState<'menu' | 'rename' | 'confirm'>('menu');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const close = () => {
    setMode('menu');
    setName('');
    setBusy(false);
    onClose();
  };

  if (!group) return <Sheet visible={false} onClose={close}>{null}</Sheet>;

  return (
    <Sheet visible={!!group} onClose={close} maxHeightRatio={0.7}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 17, fontWeight: '800', color: t.text }} numberOfLines={1}>
            {group.name}
          </Text>
          <Text style={{ fontSize: 12, color: t.text2, marginTop: 4 }}>{bookCount} 本词书</Text>
        </View>
        <Pressable onPress={close} hitSlop={8}>
          <X size={18} color={t.text3} />
        </Pressable>
      </View>

      {mode === 'menu' && (
        <>
          <MenuRow
            icon={<Pencil size={18} color={t.text2} />}
            title="重命名分组"
            onPress={() => {
              setName(group.name);
              setMode('rename');
            }}
          />
          <MenuRow
            icon={<Trash size={18} color={t.danger} />}
            title="删除分组"
            desc="只删分组，组里的词书会退回「未分组」，不会丢"
            danger
            onPress={() => setMode('confirm')}
          />
        </>
      )}

      {mode === 'rename' && (
        <>
          <TextInput
            value={name}
            onChangeText={setName}
            returnKeyType="done"
            selectTextOnFocus
            placeholder="分组名称"
            placeholderTextColor={t.text3}
            onSubmitEditing={async () => {
              const v = name.trim();
              if (!v) return;
              await renameGroup(group.id, v);
              close();
              onDone('分组已重命名');
            }}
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
            label="保存名称"
            style={{ marginTop: 12 }}
            onPress={async () => {
              const v = name.trim();
              if (!v) return;
              await renameGroup(group.id, v);
              close();
              onDone('分组已重命名');
            }}
          />
        </>
      )}

      {mode === 'confirm' && (
        <>
          <Text style={{ fontSize: 14, color: t.text, lineHeight: 21, marginBottom: 14 }}>
            确定删除分组「{group.name}」吗？
            {bookCount > 0
              ? `组里的 ${bookCount} 本词书会退回「未分组」，学习进度不会丢。`
              : '这个分组现在是空的。'}
          </Text>
          <PrimaryBtn
            label={busy ? '删除中…' : '确认删除'}
            disabled={busy}
            style={{ backgroundColor: t.danger }}
            onPress={async () => {
              setBusy(true);
              try {
                await deleteGroup(group.id);
                close();
                onDone('分组已删除');
              } finally {
                setBusy(false);
              }
            }}
          />
          <Pressable onPress={() => setMode('menu')} style={{ alignItems: 'center', paddingVertical: 12 }}>
            <Text style={{ fontSize: 14, color: t.text2 }}>取消</Text>
          </Pressable>
        </>
      )}
    </Sheet>
  );
}

function MenuRow({
  icon,
  title,
  desc,
  onPress,
  danger,
}: {
  icon: React.ReactNode;
  title: string;
  desc?: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, minHeight: 52 }}
    >
      {icon}
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: danger ? t.danger : t.text }}>{title}</Text>
        {desc ? <Text style={{ fontSize: 12, color: t.text3, marginTop: 4 }}>{desc}</Text> : null}
      </View>
    </Pressable>
  );
}

function GroupOption({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 14,
        marginBottom: 8,
        borderRadius: RADIUS.card,
        backgroundColor: active ? t.primaryWeak : t.surface2,
      }}
    >
      <Text style={{ flex: 1, fontSize: 15, color: t.text }}>{label}</Text>
      {active && <Check size={16} color={t.primary} />}
    </Pressable>
  );
}
