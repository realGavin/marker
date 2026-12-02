/**
 * V2 course-page sections (architecture §5.2): preview hero, Course DNA,
 * conditions (satellite greenness + course notices), weather, AI summary,
 * booking links, holes list. Each section hides itself when it has no data,
 * so a course with nothing new still renders exactly like V1.
 */
import React, { useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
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
  viewSourceBadge,
} from "@marker/skin-golf";
import { colors, spacing, type } from "./theme";
import { scoreColor } from "./ConditionScore";
import { PlacePhoto } from "./PlacePhoto";
import { ImageBadge, Meter, RowLink, SectionHeader, Sparkline, golfStyles } from "./golf";
import { useBestHoleViews, useCourseHoles, viewKey, isLengthDerived, elevationShort } from "../lib/holes";
import { useCourseNotices, useCourseSummary, useGreennessTrend, type SummaryAspectKey } from "../lib/conditions";
import { useForecast } from "../lib/weather";
import { bookingLinks, useBookingChannels } from "../lib/booking";
import { trackCourseEvent } from "../lib/events";
import { isViewerConfigured, resolveAssetUrl } from "../lib/viewer";

const shortDate = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString([], { month: "short", day: "numeric" });

// ---------------------------------------------------------------- hero

/**
 * Best still for the course (overview, else hole 1's tee view) with its
 * provenance badge; otherwise the aerial photo. "Walk the course" opens the
 * holes screen (live 3D) whenever the course has mapped holes.
 */
export function PreviewHero({
  placeId,
  slug,
  onWalk,
}: {
  placeId: string;
  slug: string;
  onWalk: (hole?: number) => void;
}) {
  const { data: holes } = useCourseHoles(placeId);
  const { data: views } = useBestHoleViews(placeId);
  const [imgFailed, setImgFailed] = useState(false);
  const hole1 = holes?.find((h) => h.number === 1);
  const still =
    views?.[viewKey(null, "overview")] ?? (hole1 ? views?.[viewKey(hole1.id, "tee_ahead")] : undefined) ?? null;
  const stillUrl = resolveAssetUrl(still?.asset_url);
  const canWalk = (holes?.length ?? 0) > 0;

  return (
    <View style={{ marginBottom: spacing.md }}>
      {still && stillUrl && !imgFailed ? (
        <Pressable onPress={() => canWalk && onWalk(still.kind === "overview" ? undefined : 1)}>
          <Image
            source={{ uri: stillUrl }}
            onError={() => setImgFailed(true)}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={200}
            style={styles.hero}
          />
          <ImageBadge text={viewSourceBadge(still.source)} />
        </Pressable>
      ) : (
        <PlacePhoto slug={slug} height={190} />
      )}
      {canWalk && (
        <Pressable style={[golfStyles.outlineButton, { marginTop: spacing.sm }]} onPress={() => onWalk()}>
          <Ionicons name="cube-outline" size={18} color={colors.primary} />
          <Text style={golfStyles.outlineButtonText}>Walk the course</Text>
          <Text style={[type.label, { marginLeft: 2 }]}>
            {holes!.length} holes{isViewerConfigured ? " · 3D" : ""}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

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

// ---------------------------------------------------------------- weather

export function WeatherCard({
  lat,
  lng,
  teeTime,
}: {
  lat: number | undefined;
  lng: number | undefined;
  /** The golfer's next tee-time reminder here, if any; otherwise "now". */
  teeTime: Date | null;
}) {
  const { data: f, isPending } = useForecast(lat, lng, teeTime);
  if (lat == null || lng == null) return null;
  if (!f) {
    if (!teeTime || isPending) return null;
    return (
      <View style={golfStyles.card}>
        <SectionHeader title="Weather" note="NWS" />
        <Text style={type.caption}>
          No forecast yet for your tee time on {teeTime.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} —
          the National Weather Service forecasts about 7 days ahead.
        </Text>
      </View>
    );
  }
  const when = teeTime
    ? `For your tee time · ${teeTime.toLocaleDateString([], { weekday: "short" })} ${teeTime.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
    : "Right now";
  return (
    <View style={golfStyles.card}>
      <SectionHeader title="Weather" note="NWS forecast" />
      <Text style={[type.caption, { marginBottom: spacing.xs }]}>{when}</Text>
      <View style={styles.instrumentRow}>
        <View style={[styles.instrument, styles.instrumentDivider]}>
          <Text style={type.numeral}>{Math.round(f.tempF)}°</Text>
          <Text style={type.label}>°F</Text>
        </View>
        <View style={[styles.instrument, styles.instrumentDivider]}>
          <Text style={type.numeral}>{f.windMph ?? "–"}</Text>
          <Text style={type.label}>mph wind{f.windDirection ? ` ${f.windDirection}` : ""}</Text>
        </View>
        <View style={styles.instrument}>
          <Text style={type.numeral}>{f.precipPct ?? 0}%</Text>
          <Text style={type.label}>Rain chance</Text>
        </View>
      </View>
      <Text style={type.body}>{f.shortForecast}</Text>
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
  hero: { width: "100%", height: 210, borderRadius: 4, backgroundColor: "#E4E9E2" },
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
