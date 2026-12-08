/**
 * 「把这个词加到哪本书」面板 —— 背词页长按底栏那颗「错题」按钮弹出。
 *
 * 列出所有**能改的**词书（内置的随包发、改了下次更新会被覆盖，所以不列），
 * 点一下即加入；底部还能就地新建一本，建完自动把当前这个词放进去
 * （用户要求：「长按可以选择把它添加到任意词书里，还可以在这个页面里新建词书」）。
 */
import React from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Check, Plus } from 'lucide-react-native';
import type { WordBook, WordEntry } from '../types';
import { useBooks, WRONG_BOOK_ID } from '../stores/bookStore';
import { useSettings } from '../stores/settingsStore';
import { GhostBtn, PrimaryBtn, Sheet } from './ui';
import { useTheme } from '../themeCtx';
import { RADIUS } from '../theme';

export function AddToBookSheet({
  entry,
  entries,
  visible,
  onClose,
  onDone,
  destination,
}: {
  entry: WordEntry | null;
  entries?: WordEntry[];
  visible: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
  destination?: { selected: string | null; select: (bookId: string | null) => void };
}) {
  const t = useTheme();
  const books = useBooks((s) => s.books);
  const save = useBooks((s) => s.save);
  const addEntries = useBooks((s) => s.addEntries);
  const studyLevel = useSettings((s) => s.studyLevel);
  const [creating, setCreating] = React.useState(false);
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const choosing = destination !== undefined;
  React.useEffect(() => {
    if (!visible) { setCreating(false); setName(''); }
  }, [visible]);

  const selected = entries ?? (entry ? [entry] : []);
  const mine = books.filter((b) => !b.ephemeral && b.id !== WRONG_BOOK_ID);
  const inBook = (b: WordBook) => selected.length > 0 &&
    selected.every((word) => b.wordIds.includes(word.id));
  const wrong = books.find((b) => b.id === WRONG_BOOK_ID);

  const run = async (action: () => Promise<string>) => {
    if ((!choosing && !selected.length) || busy) return;
    setBusy(true);
    try {
      const message = await action();
      onClose();
      onDone(message);
    } catch {
      onDone(choosing ? '保存词书失败，请重试' : '加入失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const addTo = (b: WordBook) => run(async () => {
    const count = await addEntries(b.id, selected);
    return count > 0 ? `已加入「${b.name}」` : `「${b.name}」已有所选单词`;
  });

  const choose = (bookId: string | null) => {
    destination?.select(bookId);
    onClose();
  };

  const addWrong = () => run(async () => {
    for (const word of selected) await useBooks.getState().addToWrongBook(word);
    return '已加入错题本';
  });

  const createAndAdd = () => run(async () => {
    const nm = name.trim() || `我的词书（${selected[0]?.word ?? '错题复习'}）`;
    const book: WordBook = {
      id: `my-${Date.now()}`,
      name: nm,
      description: choosing ? '自建词书 · 熟练错题归档' : '自建词书 · 从背词页新建',
      level: studyLevel,
      source: 'ai',
      createdAt: Date.now(),
      wordIds: selected.map((word) => word.id),
      entries: selected,
    };
    await save(book);
    if (choosing) destination.select(book.id);
    setName('');
    setCreating(false);
    return choosing ? `将移到「${nm}」` : `已新建「${nm}」并加入 ${selected.length} 词`;
  });

  return (
    <Sheet visible={visible} onClose={onClose} maxHeightRatio={0.7}>
      <Text style={{ fontSize: 17, fontWeight: '800', color: t.text }}>
        {choosing ? '选择错题移出方式' : selected.length === 1 ? `把「${selected[0].word}」加到…` : `加入词书 · ${selected.length} 词`}
      </Text>
      <Text style={{ fontSize: 13, color: t.text2, marginTop: 4 }}>
        {choosing ? '选定后用于下一次符合条件的错题。' : '点一下就加进去，底部可以新建词书。'}
      </Text>

      <ScrollView style={{ marginTop: 14, maxHeight: 300 }} keyboardShouldPersistTaps="handled">
        {choosing ? <GhostBtn label={destination.selected === null ? '直接移出 · 已选' : '直接移出'}
          onPress={() => choose(null)} /> :
          <GhostBtn label={wrong && inBook(wrong) ? '错题本 · 已加入' : '错题本'} onPress={() => void addWrong()} />}
        {mine.length === 0 ? (
          <Text style={{ fontSize: 14, color: t.text3, paddingVertical: 16 }}>
            {choosing ? '还没有目标词书，可以在下面新建。' : '还没有可选的词书，可以在下面新建。'}
          </Text>
        ) : (
          mine.map((b) => {
            const already = choosing ? destination.selected === b.id : inBook(b);
            return (
              <Pressable
                key={b.id}
                disabled={busy}
                onPress={() => choosing ? choose(b.id) : void addTo(b)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingVertical: 14,
                  paddingHorizontal: 12,
                  borderRadius: RADIUS.card,
                  backgroundColor: pressed ? t.primaryWeak : 'transparent',
                  borderBottomWidth: 1,
                  borderBottomColor: t.border,
                })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: t.text }} numberOfLines={1}>
                    {b.name}
                  </Text>
                  <Text style={{ fontSize: 12, color: t.text3, marginTop: 2 }}>
                    {b.entries.length} 词{already ? (choosing ? ' · 已选' : ' · 已在里面') : ''}
                  </Text>
                </View>
                {already ? (
                  <Check size={18} color={t.primary} />
                ) : (
                  <Plus size={18} color={t.text2} />
                )}
              </Pressable>
            );
          })
        )}
      </ScrollView>

      {/* 现场新建 */}
      {creating ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="给新词书起个名"
            placeholderTextColor={t.text3}
            autoFocus
            style={{
              minHeight: 48,
              borderRadius: RADIUS.btn,
              borderWidth: 1,
              borderColor: t.border,
              backgroundColor: t.surface2,
              paddingHorizontal: 14,
              color: t.text,
              fontSize: 15,
            }}
          />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <GhostBtn label="取消" style={{ flex: 1 }} onPress={() => { setCreating(false); setName(''); }} />
            <PrimaryBtn label={choosing ? '建好并选中' : '建好并加入'} disabled={busy} style={{ flex: 1 }} onPress={() => void createAndAdd()} />
          </View>
        </View>
      ) : (
        <GhostBtn
          label="＋ 新建词书"
          style={{ marginTop: 14 }}
          onPress={() => setCreating(true)}
        />
      )}
    </Sheet>
  );
}
