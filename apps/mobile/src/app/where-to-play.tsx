/**
 * Courses worth playing is the main discovery route. The opt-in Nearby mode
 * (architecture §4.8) uses saved preferences and location → deterministic `rank_courses` (no AI) → ranked courses with
 * reason chips. At most one paid course appears, only in its own clearly
 * labelled Featured slot, never inside the ranked list. Location is used for
 * this one call and never stored. Entry: Explore (Discover card and the Map
 * mode button).
 */
import { useHeaderHeight } from "expo-router/react-navigation";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import { Text, TextInput } from "../ui/Typography";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import * as Location from "expo-location";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  DNA_DIFFICULTIES,
  DNA_DIFFICULTY_LABELS,
  DNA_STYLES,
  DNA_STYLE_LABELS,
  PRICE_BANDS,
  rankReasonCopy,
} from "@marker/skin-golf";
import { colors, radii, spacing, type } from "../ui/theme";
import { CompareBar, SectionHeader, ToneChip, golfStyles, toggleCompare } from "../ui/golf";
import {
  DEFAULT_PREFERENCES,
  DRIVE_CHOICES,
  formatDriveEstimate,
  useGolferPreferences,
  useRankCourses,
  useSaveGolferPreferences,
  type GolferPreferences,
  type RankedCourse,
} from "../lib/decide";
import { useMyLogs, useProfile } from "../lib/data";
import { regionCentre, searchAll, stateName } from "../lib/pins";
import { SaveSheet } from "../ui/SaveSheet";
import { CourseDiscovery } from "../ui/CourseDiscovery";
import { courseExperiences } from "../lib/course-experiences";
import { useAuth, useRequireSignIn } from "../providers/auth";

const sameArr = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const samePrefs = (a: GolferPreferences, b: GolferPreferences) =>
  sameArr(a.styles, b.styles) &&
  a.difficulty === b.difficulty &&
  sameArr(a.price_bands, b.price_bands) &&
  a.max_drive_min === b.max_drive_min &&
  a.walkable === b.walkable;

export default function WhereToPlayScreen() {
  const { experience, region, nearby } = useLocalSearchParams<{ experience?: string; region?: string; nearby?: string }>();
  if (nearby === "1") return <NearbyCourseFinder />;
  const category = courseExperiences.find(({ tag }) => tag === experience);
  return <CourseDiscovery key={`${category?.tag ?? ""}:${region ?? ""}`} experience={category} initialRegion={region} />;
}

function NearbyCourseFinder() {
  const headerHeight = useHeaderHeight();
  const router = useRouter();
  const { data: saved } = useGolferPreferences();
  const savePrefs = useSaveGolferPreferences();
  const { session } = useAuth();
  const rank = useRankCourses();
  const [prefs, setPrefs] = useState<GolferPreferences>(DEFAULT_PREFERENCES);
  const [seeded, setSeeded] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(true);
  const [locError, setLocError] = useState<string | null>(null);
  const [locDenied, setLocDenied] = useState(false);
  const { region } = useLocalSearchParams<{ region?: string }>();
  const initialRegion = useRef(region);
  const [origin, setOrigin] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [destination, setDestination] = useState("");
  const destinations = useMemo(() => destination.trim().length < 2 ? [] :
    searchAll(destination, { limit: 40 }).filter(r => r.kind === "city" || r.kind === "region").slice(0, 5), [destination]);
  const [savingCourse, setSavingCourse] = useState<RankedCourse | null>(null);
  const requireSignIn = useRequireSignIn();
  const { data: profile } = useProfile();
  const [locating, setLocating] = useState(false);
  const [compare, setCompare] = useState<string[]>([]);

  useEffect(() => {
    if (saved && !seeded) {
      setPrefs({
        styles: saved.styles,
        difficulty: saved.difficulty,
        price_bands: saved.price_bands,
        max_drive_min: saved.max_drive_min ?? DEFAULT_PREFERENCES.max_drive_min,
        walkable: saved.walkable,
      });
      setSeeded(true);
    }
  }, [saved, seeded]);

  const rankCourses = rank.mutate;
  useEffect(() => {
    const code = initialRegion.current;
    if (!code || (session && !seeded)) return;
    initialRegion.current = undefined;
    const centre = regionCentre(code);
    if (centre) {
      setOrigin({ ...centre, label: stateName(code) });
      setPrefsOpen(false);
      rankCourses({ ...centre, prefs });
    }
  }, [session, seeded, prefs, rankCourses]);

  const openSave = (course: RankedCourse) => {
    if (requireSignIn("Sign in to save courses to your collection.")) setSavingCourse(course);
  };

  const toggleIn = (key: "styles" | "price_bands", v: string) =>
    setPrefs((p) => ({ ...p, [key]: p[key].includes(v) ? p[key].filter((x) => x !== v) : [...p[key], v] }));

  const find = async (useDevice = false) => {
    setLocError(null);
    setLocating(true);
    try {
      // Save first (best-effort) so the sheet remembers next time.
      // (signed-in golfers only: a guest's choices live just for this visit)
      if (session && (!saved?.saved || !samePrefs(prefs, saved))) savePrefs.mutate(prefs);
      if (origin && !useDevice) {
        setPrefsOpen(false);
        rank.mutate({ lat: origin.lat, lng: origin.lng, prefs });
        return;
      }
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        setLocDenied(true);
        // Not a dead end: rank from the home state's centre when we know it.
        const home = profile?.home_region ? regionCentre(profile.home_region) : null;
        if (home && profile?.home_region) {
          setOrigin({ ...home, label: stateName(profile.home_region) });
          setPrefsOpen(false);
          rank.mutate({ lat: home.lat, lng: home.lng, prefs });
          return;
        }
        setLocError("Location is off. Enter a city or state to find courses there.");
        return;
      }
      setLocDenied(false);
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setOrigin(null);
      setPrefsOpen(false);
      rank.mutate({ lat: loc.coords.latitude, lng: loc.coords.longitude, prefs });
    } catch {
      setLocError("Couldn't get your location. Try again in a moment.");
    } finally {
      setLocating(false);
    }
  };

  const busy = locating || rank.isPending;
  const result = rank.data;

  return (
    <>
      <Stack.Screen options={{ title: "Nearby courses", headerBackTitle: "Map" }} />
      <ScrollView contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled" style={styles.container} contentContainerStyle={{ padding: spacing.md, paddingTop: headerHeight + spacing.md, paddingBottom: 120 }}>
        <View style={golfStyles.card}>
          <Text style={type.heading}>Search from</Text>
          <TextInput style={styles.destination} accessibilityLabel="Search for a city or state"
            autoCorrect={false} placeholder="City or state" clearButtonMode="while-editing"
            value={destination} onChangeText={setDestination} />
          {destinations.map(area => {
            const label = area.kind === "city" ? `${area.city}, ${area.region}` : area.regionName;
            return <Pressable key={label} accessibilityRole="button" disabled={busy} style={styles.originChoice}
              onPress={() => {
                initialRegion.current = undefined;
                setDestination("");
                setOrigin({ label, lat: area.lat, lng: area.lng });
                setLocError(null);
                setLocDenied(false);
                setPrefsOpen(false);
                rank.mutate({ lat: area.lat, lng: area.lng, prefs });
              }}><Text style={type.body}>{label}</Text></Pressable>;
          })}
          {destination.trim().length >= 2 && !destinations.length && <Text style={type.caption}>No matching city or state.</Text>}
          {origin && <Pressable accessibilityRole="button" style={styles.originChoice} disabled={busy} onPress={() => find(true)}>
            <Text style={type.body}>Use my location instead</Text>
          </Pressable>}
        </View>
        {/* ---------------- preferences */}
        <View style={golfStyles.card}>
          <Pressable style={styles.prefsHeader} onPress={() => setPrefsOpen((o) => !o)}>
            <Text style={type.heading}>Your preferences</Text>
            <Ionicons name={prefsOpen ? "chevron-up" : "chevron-down"} size={16} color={colors.textSecondary} />
          </Pressable>
          {!prefsOpen && <Text style={type.caption}>{prefsSummary(prefs)}</Text>}
          {prefsOpen && (
            <>
              <Text style={[type.label, styles.prefLabel]}>Style</Text>
              <View style={golfStyles.chipRow}>
                {DNA_STYLES.map((s) => (
                  <Chip key={s} label={DNA_STYLE_LABELS[s]} on={prefs.styles.includes(s)} onPress={() => toggleIn("styles", s)} />
                ))}
              </View>

              <Text style={[type.label, styles.prefLabel]}>Challenge</Text>
              <View style={golfStyles.chipRow}>
                <Chip label="Any" on={prefs.difficulty == null} onPress={() => setPrefs((p) => ({ ...p, difficulty: null }))} />
                {DNA_DIFFICULTIES.map((d) => (
                  <Chip
                    key={d}
                    label={DNA_DIFFICULTY_LABELS[d]}
                    on={prefs.difficulty === d}
                    onPress={() => setPrefs((p) => ({ ...p, difficulty: p.difficulty === d ? null : d }))}
                  />
                ))}
              </View>

              <Text style={[type.label, styles.prefLabel]}>Green fees</Text>
              <View style={golfStyles.chipRow}>
                {PRICE_BANDS.map((b) => (
                  <Chip key={b} label={b} on={prefs.price_bands.includes(b)} onPress={() => toggleIn("price_bands", b)} />
                ))}
              </View>
              <Text style={[type.caption, { fontSize: 10, marginTop: 4 }]}>
                Courses with no fee band on file aren't excluded.
              </Text>

              <Text style={[type.label, styles.prefLabel]}>Max drive (est.)</Text>
              <View style={golfStyles.chipRow}>
                {DRIVE_CHOICES.map((m) => (
                  <Chip
                    key={m}
                    label={`≈ ${m < 60 ? `${m} min` : `${m / 60} h`}`}
                    on={prefs.max_drive_min === m}
                    onPress={() => setPrefs((p) => ({ ...p, max_drive_min: m }))}
                  />
                ))}
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={type.body}>Walkable</Text>
                  <Text style={type.caption}>Prefer courses that are easy to walk (est.)</Text>
                </View>
                <Switch
                  value={prefs.walkable}
                  onValueChange={(v) => setPrefs((p) => ({ ...p, walkable: v }))}
                  trackColor={{ false: "#DADAD6", true: colors.accentFill }}
                  thumbColor="#FFF"
                />
              </View>
            </>
          )}
          <Pressable
            style={[golfStyles.primaryButton, { marginTop: spacing.md }, busy && { opacity: 0.6 }]}
            onPress={() => find()}
            disabled={busy}
          >
            {busy ? <ActivityIndicator color="#FFF" /> : <Ionicons name="locate-outline" size={18} color="#FFF" />}
            <Text style={golfStyles.primaryButtonText}>{origin ? `Find courses near ${origin.label}` : "Find courses near me"}</Text>
          </Pressable>
          <Text style={[type.caption, { fontSize: 10, marginTop: spacing.xs, textAlign: "center" }]}>
            Your location is used for this search only and never saved.
          </Text>
        </View>

        {locError && <Text style={[type.caption, { color: "#B4552D", marginTop: spacing.sm }]}>{locError}</Text>}
        {origin && (
          <Text style={[type.caption, { marginTop: spacing.sm }]}>
            Drive times are estimated from the directory’s course center for {origin.label}.
          </Text>
        )}
        {locDenied && (
          <Pressable onPress={() => Linking.openSettings()} hitSlop={8} style={{ marginTop: spacing.xs }}>
            <Text style={{ color: colors.primary, fontSize: 14, fontWeight: "600" }}>Open Settings to turn on location</Text>
          </Pressable>
        )}
        {rank.isError && (
          <Text style={[type.caption, { color: "#B4552D", marginTop: spacing.sm }]}>
            Couldn't rank courses right now. Please try again.
          </Text>
        )}

        {/* ---------------- featured (paid, labelled, separate) */}
        {result?.featured && (
          <View style={[golfStyles.card, styles.featured]}>
            <SectionHeader title="Featured" note="Paid placement" />
            <ResultRow
              course={result.featured}
              onSave={openSave}
              compareOn={compare.includes(result.featured.slug)}
              onToggleCompare={() => setCompare((c) => toggleCompare(c, result.featured!.slug))}
            />
            <Text style={golfStyles.footnote}>
              This course pays to be featured. It's shown here only, never mixed into the ranking below.
            </Text>
          </View>
        )}

        {/* ---------------- organic */}
        {result && (
          <View style={golfStyles.card}>
            <SectionHeader title="Best matches" note={`${result.organic.length} courses`} />
            {result.organic.length === 0 ? (
              <Text style={type.caption}>
                Nothing matched within your drive. Try a longer drive or fewer preferences.
              </Text>
            ) : (
              result.organic.map((c, i) => (
                <ResultRow
                  key={c.place_id}
                  rank={i + 1}
                  course={c}
                  onSave={openSave}
                  divider={i > 0}
                  compareOn={compare.includes(c.slug)}
                  onToggleCompare={() => setCompare((prev) => toggleCompare(prev, c.slug))}
                />
              ))
            )}
            <Text style={golfStyles.footnote}>
              ≈ Drive times are straight-line estimates, not routing. Turf and course character are estimated from open
              data.
            </Text>
          </View>
        )}
      </ScrollView>
      {savingCourse && <SaveSheet visible placeId={savingCourse.place_id} placeName={savingCourse.name} onClose={() => setSavingCourse(null)} />}
      <CompareBar
        count={compare.length}
        onClear={() => setCompare([])}
        onCompare={() => router.push(`/compare?slugs=${encodeURIComponent(compare.join(","))}`)}
      />
    </>
  );
}

function prefsSummary(p: GolferPreferences): string {
  const parts: string[] = [];
  if (p.styles.length) parts.push(p.styles.map((s) => DNA_STYLE_LABELS[s as keyof typeof DNA_STYLE_LABELS] ?? s).join(", "));
  if (p.difficulty) parts.push(DNA_DIFFICULTY_LABELS[p.difficulty as keyof typeof DNA_DIFFICULTY_LABELS] ?? p.difficulty);
  if (p.price_bands.length) parts.push(p.price_bands.join(" "));
  if (p.max_drive_min) parts.push(`≈ ${p.max_drive_min} min drive`);
  if (p.walkable) parts.push("Walkable");
  return parts.length ? parts.join(" · ") : "Any course";
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable style={[golfStyles.chip, on && golfStyles.chipActive]} onPress={onPress}>
      <Text style={[type.label, { color: on ? "#FFF" : colors.textPrimary }]}>{label}</Text>
    </Pressable>
  );
}

function ResultRow({
  course,
  rank,
  divider,
  compareOn,
  onToggleCompare,
  onSave,
}: {
  course: RankedCourse;
  rank?: number;
  divider?: boolean;
  compareOn: boolean;
  onToggleCompare: () => void;
  onSave: (course: RankedCourse) => void;
}) {
  const router = useRouter();
  const { data: logs } = useMyLogs();
  const myLog = logs?.find((l) => l.place_id === course.place_id);
  const want = myLog?.status === "want";
  const reasons = (course.reasons ?? [])
    .map((r) => ({ code: r, copy: rankReasonCopy(r) }))
    .filter((r): r is { code: string; copy: NonNullable<ReturnType<typeof rankReasonCopy>> } => r.copy !== null);

  return (
    <View style={[styles.result, divider && styles.resultDivider]}>
      <Pressable style={{ flexDirection: "row", gap: spacing.sm }} onPress={() => router.push(`/place/${course.slug}`)}>
        {rank != null && <Text style={[type.numeral, { fontSize: 18, width: 26 }]}>{rank}</Text>}
        <View style={{ flex: 1 }}>
          <Text style={[type.body, { fontWeight: "600" }]} numberOfLines={1}>
            {course.name}
          </Text>
          <Text style={type.caption}>
            {[course.city, course.region].filter(Boolean).join(", ")}
            {course.drive_min_est != null ? ` · ${formatDriveEstimate(course.drive_min_est, { short: true })}` : ""}
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Save ${course.name} to a collection`} onPress={() => onSave(course)} hitSlop={8}>
          <Ionicons
            name={want ? "bookmark" : myLog?.status === "visited" ? "checkmark-circle" : "bookmark-outline"}
            size={20}
            color={myLog?.status === "visited" ? colors.visitedPin : colors.accent}
          />
        </Pressable>
        <Pressable onPress={onToggleCompare} hitSlop={8}>
          <Ionicons
            name={compareOn ? "git-compare" : "git-compare-outline"}
            size={20}
            color={compareOn ? colors.primary : colors.textSecondary}
          />
        </Pressable>
      </Pressable>
      {reasons.length > 0 && (
        <View style={[golfStyles.chipRow, { marginTop: spacing.xs, marginLeft: rank != null ? 34 : 0 }]}>
          {reasons.map((r) => (
            <ToneChip key={r.code} label={r.copy.label} tone={r.copy.tone} />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  destination: { minHeight: 48, marginTop: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colors.background, color: colors.primary, borderRadius: radii.control },
  originChoice: { minHeight: 44, justifyContent: "center" },
  prefsHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.xs },
  prefLabel: { marginTop: spacing.md, marginBottom: spacing.xs },
  switchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.md },
  featured: { borderColor: colors.accent, borderRadius: radii.card },
  result: { paddingVertical: spacing.sm },
  resultDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
});
