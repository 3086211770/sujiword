import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { AgentSurface } from '../core/agentUi';
import { useTheme } from '../themeCtx';

export function AgentUiSurface({ surface, onAction, disabled }: { surface: AgentSurface; onAction: (name: string, args: Record<string, unknown>) => void; disabled?: boolean }) {
  const t = useTheme();
  const render = (id: string, depth = 0): React.ReactNode => {
    const node = surface.nodes.find((n) => n.id === id);
    if (!node || depth > 8) return null;
    if (node.component === 'Text') {
      let value: unknown = node.text;
      if (node.text && typeof node.text === 'object') {
        value = surface.data;
        for (const part of node.text['@path'].split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'))) {
          value = value && typeof value === 'object' && Object.hasOwn(value, part) ? (value as Record<string, unknown>)[part] : '';
        }
      }
      return <Text key={id} style={{ color: t.text, lineHeight: 24 }}>{typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, 2000) : ''}</Text>;
    }
    if (node.component === 'Button') return <Pressable key={id} disabled={disabled} accessibilityRole="button" onPress={() => { if (node.action) onAction(node.action.event.name, node.action.event.context); }} style={{ padding: 12, borderRadius: 10, backgroundColor: t.primaryWeak, opacity: disabled ? 0.5 : 1 }}>{render(node.child!, depth + 1)}</Pressable>;
    return <View key={id} style={{ flexDirection: node.component === 'Row' ? 'row' : 'column', flexWrap: 'wrap', gap: 8 }}>{node.children?.map((child) => render(child, depth + 1))}</View>;
  };
  return <View style={{ padding: 10, gap: 8, backgroundColor: t.surface2, borderRadius: 10 }}>{render('root')}</View>;
}
