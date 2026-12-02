/**
 * Small shared pieces for the V2 golf surfaces, all in the Machined Light
 * language: hairline borders, caps labels, thin numerals, gold as signal.
 */
import React from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Polyline } from "react-native-svg";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, radii, spacing, type } from "./theme";
import { scoreColor } from "./ConditionScore";

/** Section heading with an optional right-side caps note (e.g. "EST.", "AI SUMMARY"). */
export function SectionHeader({ title, note }: { title: string; note?: string }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={type.heading}>{title}</Text>
      {note ? <Text style={type.label}>{note}</Text> : null}
    </View>
  );
}

/** A 0–100 horizontal meter: caps label left, value word right, hairline track. */
export function Meter({
  label,
  value,
  display,
  lowLabel,
  highLabel,
}: {
  label: string;
  value: number;
  display: string;
  lowLabel?: string;
  highLabel?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <View style={styles.meter}>
      <View style={styles.meterTop}>
        <Text style={type.label}>{label}</Text>
        <Text style={[type.caption, { color: colors.textPrimary }]}>{display}</Text>
      </View>
      <View style={styles.meterTrack}>
        <View style={[styles.meterFill, { width: `${pct}%` }]} />
        <View style={[styles.meterTick, { left: `${pct}%` }]} />
      </View>
      {lowLabel || highLabel ? (
        <View style={styles.meterTop}>
          <Text style={[type.caption, styles.meterEnd]}>{lowLabel}</Text>
          <Text style={[type.caption, styles.meterEnd]}>{highLabel}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Minimal sparkline (no axes): values are drawn min..max over the given width/height. */
export function Sparkline({
  values,
  width = 140,
  height = 36,
  color = colors.visitedPin,
}: {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 3;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (v - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const last = pts[pts.length - 1]!;
  return (
    <Svg width={width} height={height}>
      <Polyline
        points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <Circle cx={last[0]} cy={last[1]} r={2.5} fill={color} />
    </Svg>
  );
}

/** Overlay badge for still images ("AI-rendered", "Photo by a golfer"). */
export function ImageBadge({ text, style }: { text: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.badge, style]}>
      <Text style={styles.badgeText}>{text}</Text>
    </View>
  );
}

/** Reason/fact chip. `tone` picks the border color. */
export function ToneChip({ label, tone = "neutral" }: { label: string; tone?: "positive" | "neutral" | "caution" }) {
  const c = tone === "positive" ? scoreColor("good") : tone === "caution" ? scoreColor("poor") : colors.textSecondary;
  return (
    <View style={[styles.toneChip, { borderColor: tone === "neutral" ? colors.hairline : c }]}>
      <Text style={[type.label, { color: c }]}>{label}</Text>
    </View>
  );
}

/** Tappable row inside a card: icon, title (+ subtitle), trailing icon. */
export function RowLink({
  icon,
  title,
  subtitle,
  trailing = "chevron-forward",
  onPress,
  first,
}: {
  icon?: string;
  title: string;
  subtitle?: string | null;
  trailing?: string;
  onPress: () => void;
  first?: boolean;
}) {
  return (
    <Pressable style={[styles.rowLink, !first && styles.rowLinkDivider]} onPress={onPress}>
      {icon ? <Ionicons name={icon as never} size={18} color={colors.primary} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={type.body} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? <Text style={type.caption}>{subtitle}</Text> : null}
      </View>
      <Ionicons name={trailing as never} size={16} color={colors.textSecondary} />
    </Pressable>
  );
}

/** Floating bar shown while 1–3 courses are picked for Compare. */
export function CompareBar({
  count,
  onCompare,
  onClear,
}: {
  count: number;
  onCompare: () => void;
  onClear: () => void;
}) {
  if (count === 0) return null;
  const ready = count >= 2;
  return (
    <View style={styles.compareBar}>
      <Text style={[type.caption, { color: "#FFF", flex: 1 }]}>
        {ready ? `${count} courses picked` : "Pick 1–2 more to compare"}
      </Text>
      <Pressable onPress={onClear} hitSlop={8}>
        <Text style={[type.label, { color: "#BDBDB8" }]}>Clear</Text>
      </Pressable>
      <Pressable
        style={[styles.compareButton, !ready && { opacity: 0.5 }]}
        disabled={!ready}
        onPress={onCompare}
      >
        <Ionicons name="git-compare-outline" size={15} color={colors.primary} />
        <Text style={styles.compareButtonText}>Compare</Text>
      </Pressable>
    </View>
  );
}

export const MAX_COMPARE = 3;

/** Toggle a slug in a compare selection, capped at MAX_COMPARE. */
export function toggleCompare(prev: string[], slug: string): string[] {
  if (prev.includes(slug)) return prev.filter((s) => s !== slug);
  if (prev.length >= MAX_COMPARE) return prev;
  return [...prev, slug];
}

export const golfStyles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.hairline,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  footnote: { fontSize: 10, color: colors.textSecondary, marginTop: spacing.sm, letterSpacing: 0.2 },
  primaryButton: {
    height: 48,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
    flexDirection: "row",
    gap: spacing.xs,
  },
  primaryButtonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  outlineButton: {
    height: 44,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
    flexDirection: "row",
    gap: spacing.xs,
  },
  outlineButtonText: { color: colors.primary, fontSize: 15, fontWeight: "600" },
  chip: {
    borderWidth: 1,
    borderColor: colors.hairline,
    borderRadius: radii.chip,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
});

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginBottom: spacing.sm,
  },
  meter: { marginTop: spacing.sm },
  meterTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  meterTrack: {
    height: 4,
    marginTop: 6,
    marginBottom: 2,
    backgroundColor: "#ECECE8",
    borderRadius: 2,
    overflow: "visible",
  },
  meterFill: { position: "absolute", left: 0, top: 0, bottom: 0, backgroundColor: colors.primary, borderRadius: 2 },
  meterTick: { position: "absolute", top: -3, width: 2, height: 10, marginLeft: -1, backgroundColor: colors.accent },
  meterEnd: { fontSize: 10 },
  badge: {
    position: "absolute",
    left: spacing.sm,
    bottom: spacing.sm,
    backgroundColor: "rgba(20,20,20,0.78)",
    borderRadius: radii.chip,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  badgeText: { color: "#FFF", fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", fontWeight: "600" },
  toneChip: { borderWidth: 1, borderRadius: radii.chip, paddingVertical: 4, paddingHorizontal: 8 },
  rowLink: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm },
  rowLinkDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  compareBar: {
    position: "absolute",
    left: spacing.md,
    right: spacing.md,
    bottom: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.primary,
    borderRadius: radii.card,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  compareButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.surface,
    borderRadius: radii.control,
    paddingHorizontal: spacing.sm,
    height: 34,
  },
  compareButtonText: { color: colors.primary, fontWeight: "700", fontSize: 14 },
});
