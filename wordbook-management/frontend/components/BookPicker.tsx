/** 词书切换面板：列出全部词书，一眼看到进度，点一下即切换 */
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { BookOpen, Check, Sparkles, Trash } from 'lucide-react-native';
import { Sheet } from './ui';
import { useBooks, useCurrentBook } from '../stores/bookStore';
import { useProgress } from '../stores/progressStore';
import { useTheme } from '../themeCtx';
import { RADIUS } from '../theme';
import type { WordBook } from '../types';

export function BookPicker({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const books = useBooks((s) => s.books);
  const current = useCurrentBook();
  const setCurrent = useBooks((s) => s.setCurrent);
  const remove = useBooks((s) => s.remove);
  const map = useProgress((s) => s.map);

  return (
    <Sheet visible={visible} onClose={onClose} maxHeightRatio={0.8}>
      <Text style={{ fontSize: 17, fontWeight: '800', color: t.text, marginBottom: 4 }}>切换词书</Text>
      <Text style={{ fontSize: 13, color: t.text2, marginBottom: 12 }}>
        共 {books.length} 本 · 切换后进度各自独立保存
      </Text>
      <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
        {books.map((b) => (
          <BookRow
            key={b.id}
            book={b}
            active={b.id === current.id}
            learned={b.entries.filter((e) => (map[e.id]?.repetitions ?? 0) > 0).length}
            onPress={() => {
              setCurrent(b.id);
              onClose();
            }}
            onDelete={
              b.source === 'ai'
                ? () => {
                    void remove(b.id);
                  }
                : undefined
            }
          />
        ))}
      </ScrollView>
    </Sheet>
  );
}

function BookRow({
  book,
  active,
  learned,
  onPress,
  onDelete,
}: {
  book: WordBook;
  active: boolean;
  learned: number;
  onPress: () => void;
  onDelete?: () => void;
}) {
  const t = useTheme();
  const total = book.entries.length;
  const pct = total > 0 ? Math.round((learned / total) * 100) : 0;
  return (
    <Pressable
      onPress={onPress}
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
          backgroundColor: active ? t.primary : t.border,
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
          {active && <Check size={14} color={t.primary} />}
        </View>
        <Text style={{ fontSize: 12, color: t.text2, marginTop: 4 }}>
          {total} 词 · 已学 {learned}（{pct}%）
        </Text>
      </View>
      {onDelete && (
        <Pressable
          onPress={onDelete}
          hitSlop={8}
          style={{ padding: 6 }}
        >
          <Trash size={15} color={t.text3} />
        </Pressable>
      )}
    </Pressable>
  );
}
