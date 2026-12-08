import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { AgentSource } from '../services/learningAgent';
import { useTheme } from '../themeCtx';
import { FONT_SIZE } from '../theme';

/** 原生 Markdown 子集，表格横向滚动，保留代码换行与可点击词条引用。 */
export function ChatMarkdown({ content, sources, onOpenWord }: { content: string; sources?: AgentSource[]; onOpenWord: (id: string, bookId?: string) => void }) {
  const t = useTheme();
  const inline = (text: string) => text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[0-9]+\]|\*[^*]+\*)/g).map((part, i) => {
    if (part.startsWith('**')) return <Text key={i} style={{ fontWeight: '800' }}>{part.slice(2, -2)}</Text>;
    if (part.startsWith('`')) return <Text key={i} style={{ fontFamily: 'monospace', backgroundColor: t.surface2 }}>{part.slice(1, -1)}</Text>;
    if (part.startsWith('*')) return <Text key={i} style={{ fontStyle: 'italic' }}>{part.slice(1, -1)}</Text>;
    const id = /^\[(\d+)\]$/.exec(part)?.[1];
    const source = sources?.find((s) => s.id === Number(id));
    return source ? <Text key={i} accessibilityRole="link" onPress={() => onOpenWord(source.wordId, source.bookId)} style={{ color: t.primary }}>{part}</Text> : part;
  });
  const lines = content.replace(/\r/g, '').split('\n');
  const blocks: React.ReactNode[] = [];
  const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      blocks.push(<ScrollView key={i} horizontal style={{ backgroundColor: t.surface2, borderRadius: 8, padding: 10 }}><Text selectable style={{ color: t.text, fontFamily: 'monospace', lineHeight: 21 }}>{code.join('\n')}</Text></ScrollView>);
    } else if (line.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) {
      const rows = [cells(line)]; i++;
      while (i + 1 < lines.length && lines[i + 1].includes('|') && lines[i + 1].trim()) rows.push(cells(lines[++i]));
      blocks.push(<ScrollView horizontal key={i}><View accessibilityRole="summary" style={{ borderWidth: 1, borderColor: t.border, borderRadius: 6, overflow: 'hidden' }}>
        {rows.map((row, ri) => <View key={ri} style={{ flexDirection: 'row', backgroundColor: ri ? t.surface : t.surface2 }}>
          {rows[0].map((_, ci) => <View key={ci} style={{ width: 150, padding: 9, borderWidth: 0.5, borderColor: t.border }}><Text selectable style={{ color: t.text, lineHeight: 22, fontWeight: ri ? '400' : '700' }}>{inline(row[ci] ?? '')}</Text></View>)}
        </View>)}
      </View></ScrollView>);
    } else if (line.trim()) {
      const heading = /^(#{1,6})\s+(.*)/.exec(line);
      const list = /^\s*(?:[-*+] |(\d+)\. )(.*)/.exec(line);
      blocks.push(<Text key={i} selectable={!sources?.length} style={{ color: t.text, fontSize: heading ? 20 - Math.min(heading[1].length, 4) : FONT_SIZE.body, fontWeight: heading ? '700' : '400', lineHeight: 24 }}>
        {inline(heading ? heading[2] : list ? `${list[1] ? list[1] + '.' : '•'} ${list[2]}` : line)}
      </Text>);
    }
  }
  return <View style={{ gap: 7 }}>{blocks}</View>;
}
