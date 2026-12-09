/**
 * V2 course-page sections (architecture §5.2): Course DNA,
 * conditions (satellite greenness + course notices), AI summary,
 * booking links, holes list. Each section hides itself when it has no data,
 * so a course with nothing new still renders exactly like V1.
 */
import React from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  DNA_STYLE_BLURBS,
  DNA_STYLE_LABELS,
  GREENNESS_STATUS_LABELS,
  NOTICE_KIND_ICONS,
  bookingRowTitle,
  dnaCountFacts,
  dnaMeters,
  hasDna,
  noticeKindLabel,
  readDna,
} from "@marker/skin-golf";
import { colors, spacing, type } from "./theme";
import { scoreColor } from "./ConditionScore";
import { Meter, RowLink, SectionHeader, Sparkline, golfStyles } from "./golf";
import { useCourseHoles, isLengthDerived, elevationShort } from "../lib/holes";
import { useCourseNotices, useCourseSummary, useGreennessTrend, type SummaryAspectKey } from "../lib/conditions";
import { bookingLinks, useBookingChannels } from "../lib/booking";
import { trackCourseEvent } from "../lib/events";

const shortDate = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString([], { month: "short", day: "numeric" });

// ---------------------------------------------------------------- DNA

export function CourseDnaCard({ attrs }: { attrs: unknown }) {
  const dna = readDna(attrs);
  if (!hasDna(dna)) return null;
  const meters = dnaMeters
    .map((m) => ({ m, v: m.value(dna) }))
    .filter((x): x is { m: (typeof dnaMeters)[number]; v: number } => x.v != null);
  const counts = dnaCountFacts(dna);
  return (
    <View style={golfStyles.card}>
      <SectionHeader title="Course DNA" note="Derived" />
      {dna.style && (
        <View style={{ marginBottom: spacing.xs }}>
          <Text style={[type.title, { fontSize: 18 }]}>{DNA_STYLE_LABELS[dna.style]}</Text>
          <Text style={type.caption}>{DNA_STYLE_BLURBS[dna.style]}</Text>
        </View>
      )}
      {meters.map(({ m, v }) => (
        <Meter key={m.key} label={m.label} value={v} display={m.display(dna)} lowLabel={m.lowLabel} highLabel={m.highLabel} />
      ))}
      {counts.length > 0 && (
        <View style={styles.instrumentRow}>
          {counts.map((c, i, arr) => (
            <View key={c.label} style={[styles.instrument, i < arr.length - 1 && styles.instrumentDivider]}>
              <Text style={[type.numeral, { fontSize: 18 }]}>{c.value}</Text>
              <Text style={type.label}>{c.label}</Text>
            </View>
          ))}
        </View>
      )}
      <Text style={golfStyles.footnote}>
        ≈ Estimated by Marker from open map, elevation and land-cover data — not published by the course.
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- conditions

/** Satellite greenness trend + active course notices (incl. aeration). Golfer reports render separately. */
export function CourseConditionsCard({ placeId }: { placeId: string }) {
  const { data: trend } = useGreennessTrend(placeId);
  const { data: notices } = useCourseNotices(placeId);
  const latest = trend && trend.length > 0 ? trend[trend.length - 1] : null;
  if (!latest && !(notices && notices.length > 0)) return null;
  const statusColor =
    latest?.status === "green" ? scoreColor("good") : latest?.status === "brown" ? scoreColor("poor") : colors.accent;
  return (
    <View style={golfStyles.card}>
      <SectionHeader title="Conditions" />
      {latest && (
        <View style={styles.greenRow}>
          <View style={{ flex: 1 }}>
            <Text style={type.label}>Turf from space · est.</Text>
            <Text style={[type.numeral, { color: statusColor, fontSize: 20 }]}>
              {GREENNESS_STATUS_LABELS[latest.status] ?? latest.status}
            </Text>
            <Text style={type.caption}>Satellite pass {shortDate(latest.observed_on)}</Text>
          </View>
          <Sparkline values={(trend ?? []).map((p) => p.ndvi)} color={statusColor} />
        </View>
      )}
      {notices?.map((n, i) => (
        <View key={n.id} style={[styles.notice, (i > 0 || latest) && styles.noticeDivider]}>
          <Ionicons
            name={(NOTICE_KIND_ICONS[n.kind] ?? "information-circle-outline") as never}
            size={18}
            color={n.kind === "closure" ? scoreColor("poor") : colors.accent}
          />
          <View style={{ flex: 1 }}>
            <Text style={type.label}>
              {noticeKindLabel(n.kind)} · {n.ends_on ? `${shortDate(n.starts_on)} – ${shortDate(n.ends_on)}` : `From ${shortDate(n.starts_on)}`}
            </Text>
            <Text style={[type.body, { fontWeight: "600" }]}>{n.title}</Text>
            {n.body ? (
              <Text style={type.caption} numberOfLines={4}>
                {n.body}
              </Text>
            ) : null}
            <Text style={[type.caption, { fontSize: 10, marginTop: 2 }]}>Posted by the course</Text>
          </View>
        </View>
      ))}
      {latest && (
        <Text style={golfStyles.footnote}>
          Turf color is estimated from Sentinel-2 satellite imagery (NDVI) and can lag a few days.
        </Text>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- AI summary

const ASPECTS: Array<{ key: SummaryAspectKey; label: string }> = [
  { key: "views", label: "Views" },
  { key: "vibe", label: "Vibe" },
  { key: "crowds", label: "Crowds" },
  { key: "pace", label: "Pace" },
];

const toneColor = (t: "positive" | "mixed" | "negative") =>
  t === "positive" ? scoreColor("good") : t === "negative" ? scoreColor("poor") : scoreColor("ok");

export function SummaryCard({ placeId }: { placeId: string }) {
  const { data: s } = useCourseSummary(placeId);
  if (!s) return null;
  const n = (s.source_counts?.notes ?? 0) + (s.source_counts?.conditions ?? 0);
  return (
    <View style={golfStyles.card}>
      <SectionHeader title="What golfers say" note="AI summary" />
      <Text style={type.body}>{s.summary}</Text>
      {ASPECTS.map(({ key, label }) => {
        const a = s.aspects?.[key];
        if (!a) return null;
        return (
          <View key={key} style={styles.aspectRow}>
            <View style={[styles.toneDot, { backgroundColor: toneColor(a.tone) }]} />
            <Text style={[type.label, { width: 64 }]}>{label}</Text>
            <Text style={[type.caption, { flex: 1, color: colors.textPrimary }]}>{a.text}</Text>
          </View>
        );
      })}
      <Text style={golfStyles.footnote}>
        AI summary of {n > 0 ? `${n} ` : ""}public golfer notes and condition reports. Not written or reviewed by the
        course.
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- booking

export function BookingCard({ placeId, teeTimeIso }: { placeId: string; teeTimeIso?: string }) {
  const { data: rows } = useBookingChannels(placeId);
  const links = bookingLinks(rows);
  if (links.length === 0) return null;
  return (
    <View style={golfStyles.card}>
      <SectionHeader title="Book a tee time" />
      {links.map((l, i) => (
        <RowLink
          key={l.def.key}
          first={i === 0}
          icon={l.def.icon}
          title={bookingRowTitle(l.def)}
          subtitle={`Booking handled by ${l.def.label}`}
          trailing="open-outline"
          onPress={() => {
            const url = l.def.buildUrl(l.url, teeTimeIso);
            if (!url) return;
            trackCourseEvent(placeId, "booking_click", l.def.key);
            Linking.openURL(url).catch(() => {});
          }}
        />
      ))}
      <Text style={golfStyles.footnote}>
        Marker links you to the booking partner. We never take a booking or a payment.
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- holes

export function HolesListCard({ placeId, onOpenHole }: { placeId: string; onOpenHole: (n: number) => void }) {
  const { data: holes } = useCourseHoles(placeId);
  if (!holes || holes.length === 0) return null;
  const anyDerived = holes.some((h) => isLengthDerived(h) || h.elevChangeFt != null);
  return (
    <View style={golfStyles.card}>
      <SectionHeader title="Holes" note={`${holes.length} holes`} />
      <View style={styles.holeHeaderRow}>
        <Text style={[type.label, styles.holeNum]}>#</Text>
        <Text style={[type.label, styles.holeCol]}>Par</Text>
        <Text style={[type.label, styles.holeColWide]}>Yards</Text>
        <Text style={[type.label, { flex: 1 }]}>Elevation</Text>
      </View>
      {holes.map((h) => (
        <Pressable key={h.id} style={styles.holeRow} onPress={() => onOpenHole(h.number)}>
          <Text style={[type.numeral, styles.holeNum, { fontSize: 18 }]}>{h.number}</Text>
          <Text style={[type.body, styles.holeCol]}>{h.par ?? "–"}</Text>
          <Text style={[type.body, styles.holeColWide]}>
            {h.lengthYds != null ? `${isLengthDerived(h) ? "≈" : ""}${h.lengthYds}` : "–"}
          </Text>
          <Text style={[type.caption, { flex: 1 }]}>{elevationShort(h.elevChangeFt) ?? "–"}</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.textSecondary} />
        </Pressable>
      ))}
      {anyDerived && (
        <Text style={golfStyles.footnote}>
          ≈ Yardages marked ≈ are measured from mapped hole lines; elevation is estimated from terrain data. Holes from
          OpenStreetMap.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  instrumentRow: { flexDirection: "row", paddingVertical: spacing.sm },
  instrument: { flex: 1, alignItems: "center", gap: 3 },
  instrumentDivider: { borderRightWidth: 1, borderRightColor: colors.hairline },
  greenRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  notice: { flexDirection: "row", gap: spacing.sm, paddingVertical: spacing.sm },
  noticeDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline, marginTop: spacing.xs },
  aspectRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.sm },
  toneDot: { width: 6, height: 6, borderRadius: 3 },
  holeHeaderRow: { flexDirection: "row", alignItems: "center", paddingBottom: 4 },
  holeRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  holeNum: { width: 36 },
  holeCol: { width: 44 },
  holeColWide: { width: 70 },
});
