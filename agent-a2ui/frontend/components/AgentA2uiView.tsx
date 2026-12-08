import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Circle, Line, Path, Polyline, Rect } from 'react-native-svg';
import { Sparkles } from 'lucide-react-native';
import {
  applyA2uiEvents,
  extractBoundPath,
  resolveBoundValue,
  setPointerValue,
  type A2uiSurfaceState,
} from '../core/agentUi';
import { FONT_SIZE, hexToRgba, RADIUS, SPACE } from '../theme';
import { useTheme } from '../themeCtx';

export type AgentA2uiAction = {
  name: string;
  context: Record<string, unknown>;
  label?: string;
};

type Props = {
  events: unknown[];
  disabled?: boolean;
  onAction: (action: AgentA2uiAction) => void | Promise<void>;
  onPresetPrompt?: (prompt: string) => void;
  onGestureLockChange?: (locked: boolean) => void;
};

type ChartSeries = { name: string; values: number[] };

const MAX_DEPTH = 12;

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value === 'true') return true;
    if (value === 'false') return false;
  }
  return fallback;
}

function formatNumber(value: number): string {
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)}k`;
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1).replace(/\.0$/, '');
}

function renderInlineSpans(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <Text key={idx} style={{ fontWeight: '800' }}>{part.slice(2, -2)}</Text>
    ) : part,
  );
}

function parseChartSeries(raw: unknown): ChartSeries[] {
  if (!Array.isArray(raw)) return [];
  const out: ChartSeries[] = [];
  const numericSingles: number[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      const rawVals = Array.isArray(rec.values) ? rec.values : Array.isArray(rec.data) ? rec.data : [];
      const values = rawVals.map((v) => asNumber(v, NaN)).filter((n) => Number.isFinite(n));
      if (values.length) out.push({ name: asString(rec.name), values });
    } else if (Array.isArray(item)) {
      const values = item.map((v) => asNumber(v, NaN)).filter((n) => Number.isFinite(n));
      if (values.length) out.push({ name: '', values });
    } else {
      const num = asNumber(item, NaN);
      if (Number.isFinite(num)) numericSingles.push(num);
    }
  }
  if (!out.length && numericSingles.length) out.push({ name: '', values: numericSingles });
  return out;
}

function pieSectorPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const startRad = (startDeg * Math.PI) / 180;
  const endRad = (endDeg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

function A2uiChart({
  type,
  title,
  labels,
  series,
  suffix,
  height,
}: {
  type: string;
  title: string;
  labels: string[];
  series: ChartSeries[];
  suffix: string;
  height: number;
}) {
  const t = useTheme();
  const [width, setWidth] = useState(260);
  const palette = useMemo(
    () => [t.primary, t.success, t.warn, t.danger, t.text2],
    [t.primary, t.success, t.warn, t.danger, t.text2],
  );
  const chartHeight = Math.max(120, Math.min(260, Math.round(height)));

  if (!series.length) {
    return (
      <View style={{ gap: SPACE.xs }}>
        {title ? <Text style={{ color: t.text, fontSize: FONT_SIZE.body, fontWeight: '700' }}>{title}</Text> : null}
        <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>暂无图表数据</Text>
      </View>
    );
  }

  if (type === 'pie') {
    const first = series[0];
    const items = first.values
      .map((v, idx) => ({ value: Math.max(0, v), label: labels[idx] ?? '' }))
      .filter((item) => item.value > 0);
    const total = items.reduce((sum, item) => sum + item.value, 0);
    if (!items.length || total <= 0) {
      return (
        <View style={{ gap: SPACE.xs }}>
          {title ? <Text style={{ color: t.text, fontSize: FONT_SIZE.body, fontWeight: '700' }}>{title}</Text> : null}
          <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>暂无图表数据</Text>
        </View>
      );
    }
    const size = 128;
    const cx = size / 2;
    const cy = size / 2;
    const radius = size / 2 - 6;
    let angle = -90;
    return (
      <View style={{ gap: SPACE.sm }}>
        {title ? <Text style={{ color: t.text, fontSize: FONT_SIZE.body, fontWeight: '700' }}>{title}</Text> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
          <Svg width={size} height={size}>
            {items.length === 1 ? (
              <Circle cx={cx} cy={cy} r={radius} fill={palette[0]} />
            ) : (
              items.map((item, idx) => {
                const sweep = (item.value / total) * 360;
                const d = pieSectorPath(cx, cy, radius, angle, angle + Math.max(sweep - 1.2, 0.5));
                angle += sweep;
                return <Path key={idx} d={d} fill={palette[idx % palette.length]} />;
              })
            )}
          </Svg>
          <View style={{ flex: 1, gap: SPACE.xs }}>
            {first.name ? <Text style={{ color: t.text2, fontSize: FONT_SIZE.caption }}>{first.name}</Text> : null}
            {items.map((item, idx) => {
              const pct = Math.round((item.value / total) * 100);
              return (
                <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={{ width: 8, height: 8, borderRadius: RADIUS.chip, backgroundColor: palette[idx % palette.length] }} />
                  <Text style={{ color: t.text, fontSize: FONT_SIZE.caption, flexShrink: 1 }}>
                    {item.label ? `${item.label} ` : ''}{pct}% · {formatNumber(item.value)}{suffix}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      </View>
    );
  }

  const allValues = series.flatMap((s) => s.values);
  const rawMax = allValues.length ? Math.max(...allValues) : 1;
  const maxVal = rawMax <= 0 ? 1 : rawMax;
  const count = Math.max(1, ...series.map((s) => s.values.length));
  const plotHeight = chartHeight - 12;
  const plotWidth = Math.max(120, width);

  return (
    <View
      style={{ gap: SPACE.xs }}
      onLayout={(e) => {
        const nextWidth = Math.round(e.nativeEvent.layout.width);
        if (nextWidth > 40 && nextWidth !== width) setWidth(nextWidth);
      }}
    >
      {title ? <Text style={{ color: t.text, fontSize: FONT_SIZE.body, fontWeight: '700' }}>{title}</Text> : null}
      <Svg width={plotWidth} height={chartHeight}>
        {[0, 1, 2, 3, 4].map((step) => {
          const y = 4 + (plotHeight * step) / 4;
          return <Line key={step} x1={0} y1={y} x2={plotWidth} y2={y} stroke={t.border} strokeWidth={1} />;
        })}
        {type === 'line' || type === 'area' ? (
          series.map((item, sIdx) => {
            const color = palette[sIdx % palette.length];
            const stepX = count <= 1 ? 0 : (plotWidth - 16) / (count - 1);
            const pts = item.values.map((v, idx) => ({
              x: count <= 1 ? plotWidth / 2 : 8 + idx * stepX,
              y: 4 + plotHeight - (Math.max(0, v) / maxVal) * plotHeight,
            }));
            if (!pts.length) return null;
            const pointsAttr = pts.map((p) => `${p.x},${p.y}`).join(' ');
            const areaPath = type === 'area'
              ? `M ${pts[0].x} ${4 + plotHeight} ${pts.map((p) => `L ${p.x} ${p.y}`).join(' ')} L ${pts[pts.length - 1].x} ${4 + plotHeight} Z`
              : '';
            return (
              <React.Fragment key={sIdx}>
                {areaPath ? <Path d={areaPath} fill={hexToRgba(color, 0.18)} /> : null}
                <Polyline points={pointsAttr} fill="none" stroke={color} strokeWidth={2.5} />
                {pts.map((p, idx) => (
                  <Circle key={idx} cx={p.x} cy={p.y} r={3.5} fill={color} />
                ))}
              </React.Fragment>
            );
          })
        ) : (
          series.map((item, sIdx) => {
            const color = palette[sIdx % palette.length];
            const groupW = plotWidth / count;
            const barW = Math.max(4, Math.min(28, groupW / (series.length + 1)));
            return item.values.map((v, idx) => {
              const barH = Math.max(2, (Math.max(0, v) / maxVal) * (plotHeight - 4));
              const x = idx * groupW + (groupW - barW * series.length) / 2 + sIdx * barW;
              const y = 4 + plotHeight - barH;
              return <Rect key={`${sIdx}-${idx}`} x={x} y={y} width={barW - 1} height={barH} rx={4} fill={color} />;
            });
          })
        )}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        {labels.length > 0 ? (
          <View style={{ flexDirection: 'row', gap: SPACE.sm, flex: 1 }}>
            <Text style={{ color: t.text2, fontSize: FONT_SIZE.tiny }}>{labels[0]}</Text>
            {labels.length > 2 ? (
              <Text style={{ color: t.text2, fontSize: FONT_SIZE.tiny }}>{labels[Math.floor(labels.length / 2)]}</Text>
            ) : null}
            {labels.length > 1 ? (
              <Text style={{ color: t.text2, fontSize: FONT_SIZE.tiny }}>{labels[labels.length - 1]}</Text>
            ) : null}
          </View>
        ) : <View />}
        <Text style={{ color: t.text2, fontSize: FONT_SIZE.tiny }}>{formatNumber(maxVal)}{suffix}</Text>
      </View>
      {series.some((s) => s.name) ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.md }}>
          {series.map((s, idx) => s.name ? (
            <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
              <View style={{ width: 8, height: 8, borderRadius: RADIUS.chip, backgroundColor: palette[idx % palette.length] }} />
              <Text style={{ color: t.text2, fontSize: FONT_SIZE.tiny }}>{s.name}</Text>
            </View>
          ) : null)}
        </View>
      ) : null}
    </View>
  );
}

function A2uiSlider({
  label,
  min,
  max,
  step,
  value,
  suffix,
  disabled,
  onChange,
  onGestureLockChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  suffix: string;
  disabled: boolean;
  onChange: (next: number) => void;
  onGestureLockChange?: (locked: boolean) => void;
}) {
  const t = useTheme();
  const safeMax = Math.max(max, min + step);
  const clamped = Math.max(min, Math.min(safeMax, value));
  const ratio = (clamped - min) / (safeMax - min);
  const trackWidthRef = useRef(220);
  const grantXRef = useRef(0);
  const latestRef = useRef({ min, safeMax, step, disabled, onChange, onGestureLockChange });
  useEffect(() => {
    latestRef.current = { min, safeMax, step, disabled, onChange, onGestureLockChange };
  }, [min, safeMax, step, disabled, onChange, onGestureLockChange]);

  const panResponder = useMemo(() => {
    const emitAtX = (x: number) => {
      const { min: lo, safeMax: hi, step: st, onChange: cb } = latestRef.current;
      const width = Math.max(1, trackWidthRef.current);
      const r = Math.max(0, Math.min(1, x / width));
      const raw = lo + r * (hi - lo);
      const quantized = lo + Math.round((raw - lo) / st) * st;
      cb(Math.max(lo, Math.min(hi, Number(quantized.toFixed(4)))));
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !latestRef.current.disabled,
      onMoveShouldSetPanResponder: (_evt, gs) =>
        !latestRef.current.disabled && Math.abs(gs.dx) > Math.abs(gs.dy) && Math.abs(gs.dx) > 4,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        latestRef.current.onGestureLockChange?.(true);
        const startX = Math.max(0, Math.min(trackWidthRef.current, evt.nativeEvent.locationX));
        grantXRef.current = startX;
        emitAtX(startX);
      },
      onPanResponderMove: (_evt, gs) => {
        emitAtX(grantXRef.current + gs.dx);
      },
      onPanResponderRelease: () => {
        latestRef.current.onGestureLockChange?.(false);
      },
      onPanResponderTerminate: () => {
        latestRef.current.onGestureLockChange?.(false);
      },
    });
  }, []);

  return (
    <View style={{ gap: SPACE.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>{label || '调节'}</Text>
        <Text style={{ color: t.primary, fontSize: FONT_SIZE.small, fontWeight: '700' }}>
          {formatNumber(clamped)}{suffix}
        </Text>
      </View>
      <View
        {...panResponder.panHandlers}
        onLayout={(e) => {
          if (e.nativeEvent.layout.width > 20) trackWidthRef.current = e.nativeEvent.layout.width;
        }}
        style={{ height: 34, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}
        accessibilityRole="adjustable"
        accessibilityLabel={label || '滑块'}
      >
        <View style={{ height: 6, borderRadius: RADIUS.chip, backgroundColor: t.surface2, overflow: 'hidden' }}>
          <View style={{ width: `${Math.round(ratio * 100)}%`, height: 6, backgroundColor: t.primary }} />
        </View>
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: `${Math.round(ratio * 100)}%`,
            marginLeft: -10,
            width: 20,
            height: 20,
            borderRadius: RADIUS.sheet,
            backgroundColor: t.primary,
            borderWidth: 2,
            borderColor: t.surface,
          }}
        />
      </View>
    </View>
  );
}

export default function AgentA2uiView({
  events,
  disabled = false,
  onAction,
  onPresetPrompt,
  onGestureLockChange,
}: Props) {
  const t = useTheme();
  const [surface, setSurface] = useState<A2uiSurfaceState | null>(null);
  const [localValues, setLocalValues] = useState<Record<string, unknown>>({});
  const processedCountRef = useRef(0);
  const firstEventRef = useRef<unknown>(undefined);

  useEffect(() => {
    if (!events.length) {
      processedCountRef.current = 0;
      firstEventRef.current = undefined;
      setSurface(null);
      setLocalValues({});
      return;
    }
    const resetNeeded =
      events.length < processedCountRef.current
      || firstEventRef.current !== events[0];
    const slice = resetNeeded ? events : events.slice(processedCountRef.current);
    if (!slice.length) return;
    firstEventRef.current = events[0];
    processedCountRef.current = events.length;
    setSurface((prev) => applyA2uiEvents(resetNeeded ? null : prev, slice));
  }, [events]);

  const updatePath = (path: string, nextValue: unknown) => {
    setSurface((prev) => (prev ? { ...prev, data: setPointerValue(prev.data, path, nextValue) } : prev));
  };

  if (!surface || surface.deleted) {
    return null;
  }

  const root = surface.components.root;
  if (!root) {
    return (
      <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>
        卡片内容加载中…
      </Text>
    );
  }

  const data = surface.data;

  const extractNodeText = (id: string, depth = 0): string => {
    if (depth > 4) return '';
    const node = surface.components[id];
    if (!node) return '';
    const resolved = resolveBoundValue(node.text ?? node.label, data);
    if (typeof resolved === 'string' || typeof resolved === 'number') return String(resolved);
    if (typeof node.child === 'string') return extractNodeText(node.child, depth + 1);
    return '';
  };

  const renderChildIds = (ids: unknown, seen: Set<string>, depth: number) => {
    if (!Array.isArray(ids)) return null;
    return ids.map((id) => (typeof id === 'string' ? renderNode(id, seen, depth + 1) : null));
  };

  const renderNode = (id: string, seen = new Set<string>(), depth = 0): React.ReactNode => {
    if (depth > MAX_DEPTH || seen.has(id)) return null;
    const node = surface.components[id];
    if (!node) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(id);
    const kind = asString(node.component);

    switch (kind) {
      case 'Text': {
        const text = asString(resolveBoundValue(node.text, data));
        const variant = asString(node.variant, 'body');
        const fontSize =
          variant === 'h1' ? FONT_SIZE.headline :
          variant === 'h2' ? FONT_SIZE.title :
          variant === 'h3' ? FONT_SIZE.subtitle :
          variant === 'h4' || variant === 'h5' ? FONT_SIZE.bodyLg :
          variant === 'caption' ? FONT_SIZE.caption :
          FONT_SIZE.body;
        const fontWeight = variant === 'h1' || variant === 'h2' || variant === 'h3' ? '700' : variant === 'h4' || variant === 'h5' ? '600' : '400';
        return (
          <Text
            key={id}
            selectable
            style={{
              color: variant === 'caption' ? t.text2 : t.text,
              fontSize,
              fontWeight,
              lineHeight: fontSize + 6,
            }}
          >
            {renderInlineSpans(text)}
          </Text>
        );
      }

      case 'Column': {
        const kids = Array.isArray(node.children) ? node.children : typeof node.child === 'string' ? [node.child] : [];
        return (
          <View key={id} style={{ gap: SPACE.sm }}>
            {renderChildIds(kids, nextSeen, depth)}
          </View>
        );
      }

      case 'Row': {
        const kids = Array.isArray(node.children) ? node.children : typeof node.child === 'string' ? [node.child] : [];
        const scrollable = asBoolean(node.scrollable, false);
        if (scrollable) {
          return (
            <ScrollView
              key={id}
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}
            >
              {renderChildIds(kids, nextSeen, depth)}
            </ScrollView>
          );
        }
        return (
          <View key={id} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.sm }}>
            {renderChildIds(kids, nextSeen, depth)}
          </View>
        );
      }

      case 'List': {
        const kids = Array.isArray(node.children) ? node.children : [];
        if (node.direction === 'horizontal') {
          return (
            <ScrollView
              key={id}
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ flexDirection: 'row', alignItems: 'stretch', gap: SPACE.sm }}
            >
              {renderChildIds(kids, nextSeen, depth)}
            </ScrollView>
          );
        }
        return (
          <View key={id} style={{ gap: SPACE.sm }}>
            {renderChildIds(kids, nextSeen, depth)}
          </View>
        );
      }

      case 'Card': {
        const title = asString(resolveBoundValue(node.title, data));
        const kids = typeof node.child === 'string'
          ? [node.child]
          : Array.isArray(node.children) ? node.children : [];
        return (
          <View
            key={id}
            style={{
              backgroundColor: t.surface2,
              borderRadius: RADIUS.card,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: t.border,
              padding: SPACE.md,
              gap: SPACE.sm,
            }}
          >
            {title ? <Text style={{ color: t.text, fontSize: FONT_SIZE.subtitle, fontWeight: '700' }}>{title}</Text> : null}
            {renderChildIds(kids, nextSeen, depth)}
          </View>
        );
      }

      case 'Button': {
        const primary = node.style === 'primary' || node.variant === 'primary';
        const fallbackLabel = asString(resolveBoundValue(node.label ?? node.text, data)) || '继续';
        const labelText = typeof node.child === 'string' ? (extractNodeText(node.child) || fallbackLabel) : fallbackLabel;
        const actionObj = node.action && typeof node.action === 'object' ? (node.action as Record<string, unknown>) : null;
        const eventObj = actionObj?.event && typeof actionObj.event === 'object'
          ? (actionObj.event as Record<string, unknown>)
          : actionObj;
        const actionName = asString(eventObj?.name ?? eventObj?.actionName, 'button_click');
        const rawContext = eventObj?.context && typeof eventObj.context === 'object' && !Array.isArray(eventObj.context)
          ? (eventObj.context as Record<string, unknown>)
          : {};
        return (
          <Pressable
            key={id}
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => {
              const resolvedContext = resolveBoundValue(rawContext, data);
              const context = resolvedContext && typeof resolvedContext === 'object' && !Array.isArray(resolvedContext)
                ? (resolvedContext as Record<string, unknown>)
                : {};
              void onAction({ name: actionName, context, label: labelText });
            }}
            style={({ pressed }) => ({
              minHeight: 38,
              borderRadius: RADIUS.btn,
              paddingHorizontal: SPACE.md,
              paddingVertical: SPACE.sm,
              alignItems: 'center',
              justifyContent: 'center',
              alignSelf: 'flex-start',
              backgroundColor: primary ? t.primary : t.primaryWeak,
              borderWidth: primary ? 0 : StyleSheet.hairlineWidth,
              borderColor: primary ? 'transparent' : hexToRgba(t.primary, 0.25),
              opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
            })}
          >
            <Text style={{ color: primary ? t.onPrimary : t.primary, fontSize: FONT_SIZE.body, fontWeight: '600' }}>
              {labelText}
            </Text>
          </Pressable>
        );
      }

      case 'Divider':
        return (
          <View
            key={id}
            style={{
              height: StyleSheet.hairlineWidth,
              width: '100%',
              backgroundColor: t.border,
              marginVertical: 2,
            }}
          />
        );

      case 'Progress': {
        const value = Math.max(0, Math.min(1, asNumber(resolveBoundValue(node.value, data), 0)));
        const label = asString(resolveBoundValue(node.label, data));
        return (
          <View key={id} style={{ gap: 6 }}>
            {label ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>{label}</Text>
                <Text style={{ color: t.text, fontSize: FONT_SIZE.small, fontWeight: '600' }}>{Math.round(value * 100)}%</Text>
              </View>
            ) : null}
            <View style={{ height: 10, borderRadius: RADIUS.chip, backgroundColor: t.surface2, overflow: 'hidden' }}>
              <View style={{ width: `${Math.round(value * 100)}%`, height: 10, borderRadius: RADIUS.chip, backgroundColor: t.primary }} />
            </View>
          </View>
        );
      }

      case 'Metric': {
        const label = asString(resolveBoundValue(node.label, data));
        const value = asString(resolveBoundValue(node.value, data));
        const delta = asString(resolveBoundValue(node.delta, data));
        const trend = asString(node.trend, 'flat');
        const deltaColor = trend === 'up' ? t.success : trend === 'down' ? t.danger : t.text2;
        return (
          <View
            key={id}
            style={{
              flexGrow: 1,
              minWidth: 112,
              backgroundColor: t.surface2,
              borderRadius: RADIUS.card,
              padding: SPACE.md,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: t.border,
              gap: 2,
            }}
          >
            {label ? <Text style={{ color: t.text2, fontSize: FONT_SIZE.caption }}>{label}</Text> : null}
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: SPACE.sm }}>
              <Text style={{ color: t.text, fontSize: FONT_SIZE.headline, fontWeight: '800' }}>{value}</Text>
              {delta ? <Text style={{ color: deltaColor, fontSize: FONT_SIZE.small, fontWeight: '700' }}>{delta}</Text> : null}
            </View>
          </View>
        );
      }

      case 'Chart': {
        const type = asString(node.type, 'bar');
        const title = asString(resolveBoundValue(node.title, data));
        const rawLabels = resolveBoundValue(node.labels, data);
        const labels = Array.isArray(rawLabels) ? rawLabels.map((item) => asString(item)) : [];
        const series = parseChartSeries(resolveBoundValue(node.series, data));
        const suffix = asString(resolveBoundValue(node.suffix, data));
        const height = asNumber(node.height, 180);
        return (
          <View
            key={id}
            style={{
              backgroundColor: t.surface2,
              borderRadius: RADIUS.card,
              padding: SPACE.md,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: t.border,
            }}
          >
            <A2uiChart
              type={type}
              title={title}
              labels={labels}
              series={series}
              suffix={suffix}
              height={height}
            />
          </View>
        );
      }

      case 'Slider': {
        const label = asString(resolveBoundValue(node.label, data));
        const min = asNumber(node.min, 0);
        const max = asNumber(node.max, 100);
        const step = Math.max(0.01, asNumber(node.step, 1));
        const suffix = asString(resolveBoundValue(node.suffix, data));
        const boundPath = extractBoundPath(node.value);
        const resolved = boundPath
          ? resolveBoundValue(node.value, data)
          : (id in localValues ? localValues[id] : resolveBoundValue(node.value, data));
        const current = asNumber(resolved, min);
        return (
          <A2uiSlider
            key={id}
            label={label}
            min={min}
            max={max}
            step={step}
            value={current}
            suffix={suffix}
            disabled={disabled}
            onGestureLockChange={onGestureLockChange}
            onChange={(next) => {
              if (boundPath) updatePath(boundPath, next);
              else setLocalValues((prev) => ({ ...prev, [id]: next }));
            }}
          />
        );
      }

      case 'ChoicePicker': {
        const label = asString(resolveBoundValue(node.label, data));
        const rawOptions = Array.isArray(node.options) ? node.options : Array.isArray(node.items) ? node.items : [];
        const boundPath = extractBoundPath(node.value);
        const multi = node.variant === 'multipleSelection' || node.multiSelect === true;
        const rawVal = boundPath
          ? resolveBoundValue(node.value, data)
          : (id in localValues ? localValues[id] : resolveBoundValue(node.value, data));
        const selectedList = Array.isArray(rawVal) ? rawVal.map((v) => asString(v)) : rawVal !== undefined ? [asString(rawVal)] : [];

        const toggle = (optionValue: string) => {
          if (disabled) return;
          const next = multi
            ? (selectedList.includes(optionValue) ? selectedList.filter((v) => v !== optionValue) : [...selectedList, optionValue])
            : optionValue;
          if (boundPath) updatePath(boundPath, next);
          else setLocalValues((prev) => ({ ...prev, [id]: next }));
        };

        return (
          <View key={id} style={{ gap: 6 }}>
            {label ? <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>{label}</Text> : null}
            <ScrollView
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ flexDirection: 'row', gap: SPACE.sm }}
            >
              {rawOptions.map((opt, idx) => {
                if (!opt || typeof opt !== 'object') return null;
                const rec = opt as Record<string, unknown>;
                const optLabel = asString(resolveBoundValue(rec.label ?? rec.title, data));
                const optVal = asString(resolveBoundValue(rec.value, data), optLabel);
                if (!optLabel) return null;
                const active = selectedList.includes(optVal);
                return (
                  <Pressable
                    key={`${optVal}-${idx}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => toggle(optVal)}
                    style={{
                      paddingHorizontal: SPACE.md,
                      paddingVertical: 6,
                      borderRadius: RADIUS.sheet,
                      backgroundColor: active ? t.primary : t.surface2,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: active ? t.primary : t.border,
                    }}
                  >
                    <Text style={{ color: active ? t.onPrimary : t.text, fontSize: FONT_SIZE.small, fontWeight: active ? '700' : '400' }}>
                      {optLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        );
      }

      case 'CheckBox': {
        const label = asString(resolveBoundValue(node.label, data));
        const boundPath = extractBoundPath(node.value);
        const rawVal = boundPath
          ? resolveBoundValue(node.value, data)
          : (id in localValues ? localValues[id] : resolveBoundValue(node.value, data));
        const checked = asBoolean(rawVal, false);
        return (
          <View key={id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm }}>
            <Text style={{ color: t.text, fontSize: FONT_SIZE.body, flex: 1 }}>{label}</Text>
            <Switch
              value={checked}
              disabled={disabled}
              trackColor={{ false: t.border, true: hexToRgba(t.primary, 0.45) }}
              thumbColor={checked ? t.primary : t.surface}
              onValueChange={(next) => {
                if (boundPath) updatePath(boundPath, next);
                else setLocalValues((prev) => ({ ...prev, [id]: next }));
              }}
            />
          </View>
        );
      }

      case 'Suggestions': {
        const title = asString(resolveBoundValue(node.title, data));
        const items = Array.isArray(node.items) ? node.items : [];
        if (!items.length) return null;
        return (
          <View key={id} style={{ gap: 6 }}>
            {title ? <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>{title}</Text> : null}
            <ScrollView
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ flexDirection: 'row', gap: SPACE.sm }}
            >
              {items.map((item, idx) => {
                if (!item || typeof item !== 'object') return null;
                const rec = item as Record<string, unknown>;
                const label = asString(resolveBoundValue(rec.label, data));
                const prompt = asString(resolveBoundValue(rec.prompt, data), label);
                if (!label) return null;
                return (
                  <Pressable
                    key={`${idx}-${label}`}
                    accessibilityRole="button"
                    disabled={disabled}
                    onPress={() => {
                      if (onPresetPrompt) onPresetPrompt(prompt);
                      else void onAction({ name: 'eta.preset_prompt', context: { prompt }, label });
                    }}
                    style={({ pressed }) => ({
                      paddingHorizontal: SPACE.md,
                      paddingVertical: 6,
                      borderRadius: RADIUS.sheet,
                      backgroundColor: t.surface2,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: t.border,
                      opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
                    })}
                  >
                    <Text numberOfLines={1} style={{ color: t.primary, fontSize: FONT_SIZE.small, fontWeight: '600' }}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        );
      }

      case 'Tabs': {
        const rawTabs = Array.isArray(node.tabItems) ? node.tabItems : Array.isArray(node.tabs) ? node.tabs : [];
        if (!rawTabs.length) return null;
        const activeIndex = Math.max(0, Math.min(rawTabs.length - 1, asNumber(localValues[id], 0)));
        const activeTab = rawTabs[activeIndex] && typeof rawTabs[activeIndex] === 'object'
          ? (rawTabs[activeIndex] as Record<string, unknown>)
          : null;
        return (
          <View key={id} style={{ gap: SPACE.sm }}>
            <ScrollView
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ flexDirection: 'row', gap: SPACE.sm }}
            >
              {rawTabs.map((tab, idx) => {
                if (!tab || typeof tab !== 'object') return null;
                const rec = tab as Record<string, unknown>;
                const tabTitle = asString(resolveBoundValue(rec.title ?? rec.label, data), `标签 ${idx + 1}`);
                const selected = idx === activeIndex;
                return (
                  <Pressable
                    key={`${idx}-${tabTitle}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => setLocalValues((prev) => ({ ...prev, [id]: idx }))}
                    style={{
                      paddingHorizontal: SPACE.md,
                      paddingVertical: 6,
                      borderRadius: RADIUS.tab,
                      backgroundColor: selected ? t.primary : t.surface2,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: selected ? t.primary : t.border,
                    }}
                  >
                    <Text style={{ color: selected ? t.onPrimary : t.text2, fontSize: FONT_SIZE.small, fontWeight: selected ? '700' : '400' }}>
                      {tabTitle}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            {activeTab ? (
              typeof activeTab.child === 'string'
                ? renderNode(activeTab.child, nextSeen, depth + 1)
                : Array.isArray(activeTab.children)
                  ? <View style={{ gap: SPACE.sm }}>{renderChildIds(activeTab.children, nextSeen, depth)}</View>
                  : null
            ) : null}
          </View>
        );
      }

      case 'TextField': {
        const label = asString(resolveBoundValue(node.label, data));
        const placeholder = asString(resolveBoundValue(node.placeholder, data), '请输入');
        const prop = node.value !== undefined ? node.value : node.text;
        const boundPath = extractBoundPath(prop);
        const textVal = asString(
          boundPath
            ? resolveBoundValue(prop, data)
            : (id in localValues ? localValues[id] : resolveBoundValue(prop, data)),
        );
        return (
          <View key={id} style={{ gap: SPACE.xs }}>
            {label ? <Text style={{ color: t.text2, fontSize: FONT_SIZE.small }}>{label}</Text> : null}
            <TextInput
              value={textVal}
              editable={!disabled}
              placeholder={placeholder}
              placeholderTextColor={t.text3}
              onChangeText={(next) => {
                if (boundPath) updatePath(boundPath, next);
                else setLocalValues((prev) => ({ ...prev, [id]: next }));
              }}
              style={{
                minHeight: SPACE.tap,
                borderRadius: RADIUS.btn,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: t.border,
                backgroundColor: t.surface2,
                color: t.text,
                fontSize: FONT_SIZE.body,
                paddingHorizontal: SPACE.md,
                paddingVertical: SPACE.sm,
              }}
            />
          </View>
        );
      }

      default:
        return null;
    }
  };

  const rootKind = asString(root.component);
  const hoistedTitle = rootKind === 'Card' ? asString(resolveBoundValue(root.title, data)) : '';
  const rootKids = rootKind === 'Card'
    ? (typeof root.child === 'string' ? [root.child] : Array.isArray(root.children) ? root.children : [])
    : null;

  return (
    <View
      style={{
        backgroundColor: t.surface,
        borderRadius: RADIUS.sheet,
        borderWidth: 1,
        borderColor: hexToRgba(t.primary, 0.22),
        elevation: 2,
        shadowColor: t.shadow,
        shadowOpacity: 0.08,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        padding: SPACE.lg,
        gap: SPACE.md,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
          <Sparkles size={14} color={t.primary} />
          <Text numberOfLines={1} style={{ color: hoistedTitle ? t.text : t.primary, fontSize: hoistedTitle ? FONT_SIZE.subtitle : FONT_SIZE.tiny, fontWeight: '700', flexShrink: 1 }}>
            {hoistedTitle || '交互卡片'}
          </Text>
        </View>
        {hoistedTitle ? (
          <View style={{ paddingHorizontal: SPACE.sm, paddingVertical: 2, borderRadius: RADIUS.chip, backgroundColor: t.primaryWeak }}>
            <Text style={{ color: t.primary, fontSize: FONT_SIZE.micro, fontWeight: '700' }}>交互卡片</Text>
          </View>
        ) : null}
      </View>
      {rootKids
        ? <View style={{ gap: SPACE.sm }}>{renderChildIds(rootKids, new Set(['root']), 1)}</View>
        : renderNode('root')}
    </View>
  );
}
