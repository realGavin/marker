/**
 * Compare 2–3 courses side by side (architecture §4.8 / §5.2): DNA meters,
 * par/length, price band, golfer rating, satellite greenness and an
 * estimated drive. Reuses existing data only — no new tables. Courses are
 * passed as `?slugs=a,b,c` and can be added from saved courses or search.
 */
import { useHeaderHeight } from "expo-router/react-navigation";
import React, { useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Text, TextInput } from "../ui/Typography";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import * as Location from "expo-location";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  DNA_STYLE_LABELS,
  GREENNESS_STATUS_LABELS,
  dnaMeters,
  golfAttributes,
  readDna,
} from "@marker/skin-golf";
import { colors, radii, spacing, type } from "../ui/theme";
import { MAX_COMPARE, golfStyles } from "../ui/golf";
import { scoreColor } from "../ui/ConditionScore";
import { useMyLogs, usePlace, usePlaceRating } from "../lib/data";
import { useGreennessTrend } from "../lib/conditions";
import { estimateDriveMinutes, formatDriveEstimate } from "../lib/decide";
import { pins, searchPins } from "../lib/pins";
import { skin } from "../skin";

const LABEL_W = 92;
const ROW_H = 46;
const HEADER_H = 70;

type RowKey =
  | "style"
  | (typeof dnaMeters)[number]["key"]
  | "par"
  | "length"
  | "holes"
  | "price"
  | "rating"
  | "turf"
  | "drive";

const ROWS: Array<{ key: RowKey; label: string }> = [
  { key: "style", label: "Style" },
  ...dnaMeters.map((m) => ({ key: m.key as RowKey, label: m.label })),
  { key: "par", label: "Par" },
  { key: "length", label: "Length" },
  { key: "holes", label: "Holes" },
  { key: "price", label: "Green fees" },
  { key: "rating", label: "Golfer rating" },
  { key: "turf", label: "Turf (est.)" },
  { key: "drive", label: "Drive (est.)" },
];

export default function CompareScreen() {
  const headerHeight = useHeaderHeight();
  const { slugs: slugsParam } = useLocalSearchParams<{ slugs?: string }>();
  const { width } = useWindowDimensions();
  const [slugs, setSlugs] = useState<string[]>(() =>
    (slugsParam ?? "")
      .split(",")
      .map((s) => decodeURIComponent(s.trim()))
      .filter((s, i, all) => !!s && all.indexOf(s) === i) // no duplicate columns
      .slice(0, MAX_COMPARE),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [userLoc, setUserLoc] = useState<{ lat: number; lng: number } | null>(null);

  // Use location only if already granted; otherwise offer a button.
  useEffect(() => {
    (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted) return;
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        setUserLoc({ lat: loc.coords.latitude, lng: loc.coords.longitude });
      } catch {
        /* drive row just shows "–" */
      }
    })();
  }, []);

  const askLocation = async () => {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== "granted") return;
    const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    setUserLoc({ lat: loc.coords.latitude, lng: loc.coords.longitude });
  };

  const n = Math.max(slugs.length + (slugs.length < MAX_COMPARE ? 1 : 0), 2);
  const colW = Math.max(104, Math.floor((width - spacing.md * 2 - LABEL_W) / n));

  return (
    <>
      <Stack.Screen options={{ title: "Compare", headerBackTitle: "Back" }} />
      <ScrollView contentInsetAdjustmentBehavior="never" style={styles.container} contentContainerStyle={{ padding: spacing.md, paddingTop: headerHeight + spacing.md, paddingBottom: spacing.xl * 2 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.table}>
            <View style={{ width: LABEL_W }}>
              <View style={{ height: HEADER_H }} />
              {ROWS.map((r) => (
                <View key={r.key} style={[styles.labelCell, { height: ROW_H }]}>
                  <Text style={type.label} numberOfLines={2}>
                    {r.label}
                  </Text>
                </View>
              ))}
            </View>
            {slugs.map((s) => (
              <CompareColumn
                key={s}
                slug={s}
                width={colW}
                userLoc={userLoc}
                onRemove={() => setSlugs((prev) => prev.filter((x) => x !== s))}
              />
            ))}
            {slugs.length < MAX_COMPARE && (
              <Pressable style={[styles.addCol, { width: colW, height: HEADER_H }]} onPress={() => setPickerOpen(true)}>
                <Ionicons name="add-circle-outline" size={22} color={colors.primary} />
                <Text style={[type.label, { color: colors.primary, marginTop: 2 }]}>Add course</Text>
              </Pressable>
            )}
          </View>
        </ScrollView>

        {!userLoc && (
          <Pressable style={[golfStyles.outlineButton, { marginTop: spacing.md }]} onPress={askLocation}>
            <Ionicons name="navigate-outline" size={17} color={colors.primary} />
            <Text style={golfStyles.outlineButtonText}>Show est. drive times</Text>
          </Pressable>
        )}

        <Text style={golfStyles.footnote}>
          ≈ DNA, turf and drive times are estimates: DNA from open map and terrain data, turf from satellite imagery,
          drive time from straight-line distance (no traffic or routing). Ratings need 3+ golfers.
        </Text>
      </ScrollView>

      <AddCoursePicker
        visible={pickerOpen}
        exclude={slugs}
        onClose={() => setPickerOpen(false)}
        onPick={(slug) => {
          setSlugs((prev) => (prev.includes(slug) || prev.length >= MAX_COMPARE ? prev : [...prev, slug]));
          setPickerOpen(false);
        }}
      />
    </>
  );
}

function CompareColumn({
  slug,
  width,
  userLoc,
  onRemove,
}: {
  slug: string;
  width: number;
  userLoc: { lat: number; lng: number } | null;
  onRemove: () => void;
}) {
  const router = useRouter();
  const { data: place } = usePlace(slug);
  const { data: rating } = usePlaceRating(place?.id);
  const { data: trend } = useGreennessTrend(place?.id, 8);
  const pin = useMemo(() => pins.find((p) => p.slug === slug), [slug]);
  const attrs = useMemo(() => {
    const parsed = golfAttributes.safeParse(place?.attrs);
    return parsed.success ? parsed.data : null;
  }, [place?.attrs]);
  const dna = readDna(place?.attrs);
  const turf = trend && trend.length > 0 ? trend[trend.length - 1] : null;

  const cell = (key: RowKey): React.ReactNode => {
    const meter = dnaMeters.find((m) => m.key === key);
    if (meter) {
      const v = dna ? meter.value(dna) : null;
      if (v == null || !dna) return <Dash />;
      return (
        <View style={{ alignSelf: "stretch" }}>
          <Text style={[type.caption, { color: colors.textPrimary }]} numberOfLines={1}>
            {meter.display(dna)}
          </Text>
          <View style={styles.miniTrack}>
            <View style={[styles.miniFill, { width: `${Math.max(0, Math.min(100, v))}%` }]} />
          </View>
        </View>
      );
    }
    switch (key) {
      case "style":
        return dna?.style ? <Val>{DNA_STYLE_LABELS[dna.style]}</Val> : <Dash />;
      case "par":
        return attrs?.par ? <Val num>{String(attrs.par)}</Val> : <Dash />;
      case "length":
        return attrs?.lengthYds ? (
          <Val num>{`${attrs.lengthEst ? "≈" : ""}${attrs.lengthYds.toLocaleString("en-US")}`}</Val>
        ) : (
          <Dash />
        );
      case "holes":
        return attrs?.holes ? <Val num>{String(attrs.holes)}</Val> : <Dash />;
      case "price":
        return attrs?.greenFeeBand ? <Val>{attrs.greenFeeBand}</Val> : <Dash />;
      case "rating":
        return rating ? <Val num>{`${(rating.avg / 2).toFixed(1)}`}</Val> : <Dash />;
      case "turf":
        return turf ? (
          <Text
            style={[
              type.caption,
              { color: turf.status === "green" ? scoreColor("good") : turf.status === "brown" ? scoreColor("poor") : colors.accent },
            ]}
          >
            {GREENNESS_STATUS_LABELS[turf.status] ?? turf.status}
          </Text>
        ) : (
          <Dash />
        );
      case "drive":
        return userLoc && pin ? (
          <Val>{formatDriveEstimate(estimateDriveMinutes(userLoc.lat, userLoc.lng, pin.lat, pin.lng), { short: true })}</Val>
        ) : (
          <Dash />
        );
      default:
        return <Dash />;
    }
  };

  return (
    <View style={{ width }}>
      <Pressable style={[styles.headerCell, { height: HEADER_H }]} onPress={() => router.push(`/place/${slug}`)}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 2 }}>
          <Text style={[type.body, { flex: 1, fontWeight: "600", fontSize: 13 }]} numberOfLines={2}>
            {place?.name ?? pin?.name ?? slug}
          </Text>
          <Pressable onPress={onRemove} hitSlop={10}>
            <Ionicons name="close" size={15} color={colors.textSecondary} />
          </Pressable>
        </View>
        <Text style={[type.caption, { fontSize: 11 }]} numberOfLines={1}>
          {[place?.city ?? pin?.city, place?.region ?? pin?.region].filter(Boolean).join(", ")}
        </Text>
      </Pressable>
      {ROWS.map((r) => (
        <View key={r.key} style={[styles.valueCell, { height: ROW_H }]}>
          {cell(r.key)}
        </View>
      ))}
    </View>
  );
}

const Dash = () => <Text style={type.caption}>–</Text>;
function Val({ children, num }: { children: string; num?: boolean }) {
  return (
    <Text style={num ? [type.numeral, { fontSize: 17 }] : [type.caption, { color: colors.textPrimary }]} numberOfLines={2}>
      {children}
    </Text>
  );
}

/** Pick a course to add: saved courses (want-to-play first, then played), or search all courses. */
function AddCoursePicker({
  visible,
  exclude,
  onClose,
  onPick,
}: {
  visible: boolean;
  exclude: string[];
  onClose: () => void;
  onPick: (slug: string) => void;
}) {
  const [query, setQuery] = useState("");
  const { data: logs } = useMyLogs();
  useEffect(() => {
    if (visible) setQuery("");
  }, [visible]);

  const rows = useMemo(() => {
    if (query.trim().length >= 2) {
      return searchPins(query, 20)
        .filter((p) => !exclude.includes(p.slug))
        .map((p) => ({ slug: p.slug, name: p.name, sub: [p.city, p.region].filter(Boolean).join(", "), tag: "" }));
    }
    const saved = [...(logs ?? [])].sort((a, b) => (a.status === b.status ? 0 : a.status === "want" ? -1 : 1));
    return saved
      .filter((l) => !exclude.includes(l.place.slug))
      .map((l) => ({
        slug: l.place.slug,
        name: l.place.name,
        sub: [l.place.city, l.place.region].filter(Boolean).join(", "),
        tag: l.status === "want" ? skin.vocab.wantTo : skin.vocab.visited,
      }));
  }, [query, logs, exclude]);

  if (!visible) return null;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={type.heading}>Add a course</Text>
          <Pressable onPress={onClose} hitSlop={8}>
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={16} color={colors.textSecondary} />
          <TextInput
            style={{ flex: 1, fontSize: 15, color: colors.textPrimary }}
            placeholder="Search all courses…"
            placeholderTextColor={colors.textSecondary}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
          />
        </View>
        {query.trim().length < 2 && <Text style={[type.label, { marginTop: spacing.sm }]}>Your saved courses</Text>}
        <FlatList
          style={{ maxHeight: 360 }}
          keyboardShouldPersistTaps="handled"
          data={rows}
          keyExtractor={(r) => r.slug}
          renderItem={({ item }) => (
            <Pressable style={styles.pickRow} onPress={() => onPick(item.slug)}>
              <View style={{ flex: 1 }}>
                <Text style={type.body} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={type.caption}>{item.sub}</Text>
              </View>
              {item.tag ? <Text style={type.label}>{item.tag}</Text> : null}
            </Pressable>
          )}
          ListEmptyComponent={
            <Text style={[type.caption, { marginTop: spacing.md }]}>
              {query.trim().length >= 2 ? "No matches." : "No saved courses yet — search above."}
            </Text>
          }
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  table: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderRadius: radii.card,
  },
  labelCell: {
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  headerCell: {
    padding: spacing.sm,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.hairline,
    justifyContent: "space-between",
  },
  valueCell: {
    justifyContent: "center",
    alignItems: "flex-start",
    paddingHorizontal: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.hairline,
  },
  addCol: {
    alignItems: "center",
    justifyContent: "center",
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.hairline,
  },
  miniTrack: { height: 3, marginTop: 4, backgroundColor: "#ECECE8", borderRadius: 2, overflow: "hidden" },
  miniFill: { height: 3, backgroundColor: colors.primary },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.sm,
    height: 42,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderRadius: radii.control,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.background,
  },
  pickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
});
