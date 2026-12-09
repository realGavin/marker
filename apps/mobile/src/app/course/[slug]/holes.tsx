/**
 * Walk the course (architecture §5.1, §5.2): the 3D viewer in a WebView with
 * the viewer's own chrome off (`chrome=0`); the app draws the hole strip and
 * mode buttons and drives the viewer with `setView` messages. For each hole +
 * mode the best still is shown first (golfer photo → drone → AI render, each
 * badged), with a toggle to the live 3D view.
 */
import { useHeaderHeight } from "expo-router/react-navigation";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Text } from "../../../ui/Typography";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { VIEW_MODES, viewSourceBadge, type ViewMode } from "@marker/skin-golf";
import { colors, radii, spacing, type } from "../../../ui/theme";
import { SectionHeader, golfStyles } from "../../../ui/golf";
import { StarRating } from "../../../ui/PostVisitSheet";
import { usePlace } from "../../../lib/data";
import {
  elevationPhrase,
  isLengthDerived,
  useBestHoleViews,
  useCourseHoles,
  useHoleRatingStats,
  useMyHoleRatings,
  useRateHole,
  viewKey,
  type HoleView,
} from "../../../lib/holes";
import { isViewerConfigured, parseViewerMessage, resolveAssetUrl, setViewScript, useSceneInfo, viewerUrl } from "../../../lib/viewer";
import { useRequireSignIn } from "../../../providers/auth";
import { StatusScreen } from "../../../ui/StatusScreen";

const shownRating = (r: number) => (r / 2).toFixed(1);

export default function HolesScreen() {
  const headerHeight = useHeaderHeight();
  const { slug, hole: holeParam, mode: modeParam } = useLocalSearchParams<{ slug: string; hole?: string; mode?: string }>();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { data: place, isPending: placePending, isError: placeError, refetch: refetchPlace } = usePlace(slug ?? "");
  const holesQuery = useCourseHoles(place?.id);
  const holes = holesQuery.data;
  // isLoading, not isPending: a disabled query (no place row) is "pending" forever.
  const holesPending = holesQuery.isLoading;
  const { data: views } = useBestHoleViews(place?.id);
  const { data: scene, isPending: scenePending } = useSceneInfo(slug);
  const holeIds = useMemo(() => (holes ?? []).map((h) => h.id), [holes]);
  const { data: stats } = useHoleRatingStats(holeIds);
  const { data: myRatings } = useMyHoleRatings(holeIds);
  const rateHole = useRateHole();
  const requireSignIn = useRequireSignIn();

  const initialHole = Math.max(1, Number(holeParam) || 1);
  const [hole, setHole] = useState(initialHole);
  const [mode, setMode] = useState<ViewMode>(
    modeParam === "overview" || modeParam === "flyover" ? modeParam : "tee_ahead",
  );
  const [prefer3D, setPrefer3D] = useState(false);
  const [ready, setReady] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [stillFailed, setStillFailed] = useState<Record<string, true>>({});
  const webRef = useRef<WebView>(null);

  // The URL is fixed for the life of the screen — later changes go through
  // setView messages, never a reload.
  const [uri] = useState(() => (slug ? viewerUrl(slug, { hole: initialHole, mode, chrome: 0 }) : null));

  const current = holes?.find((h) => h.number === hole) ?? null;
  // The hole strip: DB holes, else the scene's own holes (no facts/ratings
  // without DB rows). None at all = an overview-only scene (OSM has no hole
  // lines): the viewer offers just the whole-course overview and flyover.
  const strip = (holes ?? []).length
    ? (holes ?? []).map((h) => ({ key: h.id, number: h.number, par: h.par }))
    : (scene?.holes ?? []).map((h) => ({ key: `scene-${h.number}`, number: h.number, par: h.par }));
  const overviewOnly = !holesPending && !scenePending && strip.length === 0 && !!scene;
  const modes = overviewOnly
    ? [
        { key: "overview" as const, label: "Overview" },
        ...(scene?.hasTour ? [{ key: "flyover" as const, label: "Course flyover" }] : []),
      ]
    : VIEW_MODES;
  useEffect(() => {
    if (overviewOnly && mode !== "overview" && mode !== "flyover") setMode("overview");
  }, [overviewOnly, mode]);

  const sendView = useCallback(
    (h: number, m: ViewMode) => {
      if (!ready) return; // sent on 'ready' instead
      webRef.current?.injectJavaScript(setViewScript(h, m));
    },
    [ready],
  );

  useEffect(() => {
    sendView(hole, mode);
  }, [hole, mode, sendView]);

  const onMessage = (e: WebViewMessageEvent) => {
    const msg = parseViewerMessage(e.nativeEvent.data);
    if (!msg) return;
    if (msg.type === "ready") {
      setReady(true);
      setViewerError(null);
      // The effect above re-sends the current view once `ready` flips.
    } else if (msg.type === "error") {
      setViewerError(msg.message);
    }
  };

  // Best still for this hole + mode (flyover has none).
  const still: HoleView | null = useMemo(() => {
    if (!views || mode === "flyover") return null;
    if (mode === "overview") return views[viewKey(null, "overview")] ?? null;
    return current ? (views[viewKey(current.id, mode)] ?? null) : null;
  }, [views, mode, current]);
  const stillUrl = resolveAssetUrl(still?.asset_url);
  const stillKey = still ? `${still.hole_id ?? "course"}:${still.kind}` : "";
  const showStill = !!still && !!stillUrl && !prefer3D && !stillFailed[stillKey];
  const canShow3D = isViewerConfigured && !!uri && !viewerError;

  // Fixed (non-scrolling) viewer: keep it to a bit over half the width-based
  // 4:3 so the strip, modes and facts stay reachable below on small phones.
  const viewerHeight = Math.round(width * 0.72);
  const myRating = current ? (myRatings?.[current.id] ?? null) : null;
  const community = current
    ? (stats?.[current.id] ?? (current.rating && current.rating.count >= 3
        ? { avg_rating: current.rating.avg, rating_count: current.rating.count }
        : null))
    : null;
  const elev = elevationPhrase(current?.elevChangeFt);

  if (placeError) {
    return (
      <StatusScreen icon="cloud-offline-outline" title="Couldn't load this course" body="Check your connection and try again." onRetry={() => refetchPlace()} />
    );
  }
  if (!placePending && !place) {
    return <StatusScreen icon="golf-outline" title="Course not found" body="This link doesn't match a course we know." />;
  }

  return (
    <>
      <Stack.Screen options={{ title: place?.name ?? "", headerBackTitle: "Course" }} />
      {/* The viewer sits OUTSIDE the ScrollView so drag-to-look gestures in the
          WebView never fight the page scroll. */}
      <View style={[styles.container, { paddingTop: headerHeight }]}>
        {/* ---------------- viewer / still */}
        <View style={[styles.viewer, { height: viewerHeight }]}>
          {canShow3D ? (
            <WebView
              ref={webRef}
              source={{ uri: uri! }}
              style={styles.webview}
              originWhitelist={["*"]}
              javaScriptEnabled
              domStorageEnabled
              allowsInlineMediaPlayback
              scrollEnabled={false}
              bounces={false}
              overScrollMode="never"
              setSupportMultipleWindows={false}
              onMessage={onMessage}
              onError={() => setViewerError("load_failed")}
              onHttpError={() => setViewerError("load_failed")}
            />
          ) : (
            <View style={styles.viewerEmpty}>
              <Ionicons name="cube-outline" size={30} color={colors.textSecondary} />
              <Text style={[type.caption, { textAlign: "center", marginTop: spacing.xs }]}>
                {viewerError
                  ? "The 3D view isn't available for this course yet."
                  : "3D preview isn't set up in this build."}
              </Text>
            </View>
          )}
          {canShow3D && !ready && !showStill && (
            <View style={styles.viewerLoading} pointerEvents="none">
              <ActivityIndicator color="#FFF" />
              <Text style={[type.label, { color: "#FFF", marginTop: spacing.xs }]}>Loading 3D</Text>
            </View>
          )}
          {showStill && (
            <View style={StyleSheet.absoluteFill}>
              <Image
                source={{ uri: stillUrl! }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={150}
                onError={() => setStillFailed((p) => ({ ...p, [stillKey]: true }))}
              />
            </View>
          )}
          {still && stillUrl && canShow3D && (
            <View style={styles.toggle}>
              <Pressable style={[styles.toggleBtn, !prefer3D && styles.toggleOn]} onPress={() => setPrefer3D(false)}>
                <Text style={[styles.toggleText, !prefer3D && { color: "#FFF" }]}>Image</Text>
              </Pressable>
              <Pressable style={[styles.toggleBtn, prefer3D && styles.toggleOn]} onPress={() => setPrefer3D(true)}>
                <Text style={[styles.toggleText, prefer3D && { color: "#FFF" }]}>3D</Text>
              </Pressable>
            </View>
          )}
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: spacing.xl * 2 }}>
          {showStill && still && (
            <Text style={[type.caption, styles.imageCredit]}>{viewSourceBadge(still.source)}</Text>
          )}
          {/* ---------------- hole strip */}
          {holesPending || (strip.length === 0 && scenePending && isViewerConfigured) ? (
            <ActivityIndicator style={{ marginTop: spacing.md }} color={colors.primary} />
          ) : strip.length === 0 ? (
            overviewOnly ? null : (
              <Text style={[type.caption, { padding: spacing.md }]}>
                This course's holes aren't mapped yet. Holes come from OpenStreetMap.
              </Text>
            )
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.strip}
            >
              {strip.map((h) => {
                const on = h.number === hole && mode !== "overview";
                return (
                  <Pressable
                    key={h.key}
                    style={[styles.holeChip, on && styles.holeChipOn]}
                    onPress={() => {
                      setHole(h.number);
                      if (mode === "overview") setMode("tee_ahead");
                    }}
                  >
                    <Text style={[styles.holeChipNum, on && { color: "#FFF" }]}>{h.number}</Text>
                    {h.par != null && <Text style={[styles.holeChipPar, on && { color: "#DADAD6" }]}>P{h.par}</Text>}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {/* ---------------- modes */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.modes}>
            {modes.map((m) => {
              const on = mode === m.key;
              return (
                <Pressable key={m.key} style={[styles.modeBtn, on && styles.modeBtnOn]} onPress={() => setMode(m.key)}>
                  <Text style={[styles.modeText, on && { color: "#FFF" }]}>{m.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={{ paddingHorizontal: spacing.md }}>
            {/* ---------------- hole facts */}
            {current && mode !== "overview" && (
              <View style={golfStyles.card}>
                <SectionHeader title={`Hole ${current.number}`} note={current.handicap ? `Handicap ${current.handicap}` : undefined} />
                <View style={styles.instrumentRow}>
                  <View style={[styles.instrument, styles.instrumentDivider]}>
                    <Text style={type.numeral}>{current.par ?? "–"}</Text>
                    <Text style={type.label}>Par</Text>
                  </View>
                  <View style={[styles.instrument, styles.instrumentDivider]}>
                    <Text style={type.numeral}>{current.lengthYds ?? "–"}</Text>
                    <Text style={type.label}>{isLengthDerived(current) ? "≈ yds" : "yds"}</Text>
                  </View>
                  <View style={styles.instrument}>
                    <Text style={type.numeral}>
                      {current.elevChangeFt == null
                        ? "–"
                        : `${current.elevChangeFt > 0 ? "↓" : current.elevChangeFt < 0 ? "↑" : ""}${Math.abs(Math.round(current.elevChangeFt))}`}
                    </Text>
                    <Text style={type.label}>≈ ft</Text>
                  </View>
                </View>
                {elev && <Text style={[type.body, { marginTop: spacing.xs }]}>{elev} <Text style={type.caption}>(est.)</Text></Text>}
                {(current.tees ?? []).length > 0 && (
                  <View style={{ marginTop: spacing.sm }}>
                    <Text style={type.label}>Tees</Text>
                    {(current.tees ?? []).map((t) => (
                      <View key={t.name} style={styles.teeRow}>
                        <View style={[styles.teeDot, { backgroundColor: t.color ?? colors.defaultPin }]} />
                        <Text style={[type.body, { flex: 1 }]}>{t.name}</Text>
                        <Text style={type.body}>{t.yards != null ? `${t.yards} yds` : "–"}</Text>
                      </View>
                    ))}
                  </View>
                )}
                <Text style={golfStyles.footnote}>
                  Hole data from OpenStreetMap; ≈ values are measured from the map and terrain, not a scorecard.
                </Text>
              </View>
            )}

            {mode === "overview" && (
              <View style={golfStyles.card}>
                <SectionHeader title="Course overview" />
                <Text style={type.caption}>
                  {overviewOnly
                    ? "Drag to rotate, pinch to zoom. Hole-by-hole data isn't mapped for this course yet, so this is the whole course in 3D, built from open map and elevation data."
                    : "Drag to rotate, pinch to zoom. Pick a hole to jump to its tee."}
                </Text>
              </View>
            )}

            {mode === "flyover" && overviewOnly && (
              <View style={golfStyles.card}>
                <SectionHeader title="Course flyover" />
                <Text style={type.caption}>
                  A flight along the course's mapped fairway corridors, about 60 m up. It covers only the parts of the
                  course that are in OpenStreetMap, and has no hole numbers.
                </Text>
              </View>
            )}

            {/* ---------------- rating */}
            {current && mode !== "overview" && (
              <View style={golfStyles.card}>
                <SectionHeader
                  title="Rate this hole"
                  note={community ? `${shownRating(community.avg_rating)} / 10 · ${community.rating_count} ratings` : undefined}
                />
                <StarRating
                  value={myRating}
                  onChange={(r) => {
                    if (!requireSignIn("Sign in to rate holes.")) return;
                    rateHole.mutate({ holeId: current.id, rating: r });
                  }}
                />
                <Text style={[type.caption, { marginTop: spacing.xs }]}>
                  {myRating != null ? `You rated it ${shownRating(myRating)} / 10.` : "Played it? Tap to rate (+1 point)."}
                </Text>
              </View>
            )}

            {/* ---------------- photo */}
            <Pressable
              style={[golfStyles.outlineButton, { marginTop: spacing.md }]}
              onPress={() => {
                if (!requireSignIn("Sign in to add tee photos. Approved photos earn 25 points.")) return;
                router.push(
                  `/tee-photo?slug=${encodeURIComponent(slug ?? "")}${current && mode !== "overview" ? `&hole=${current.number}` : ""}`,
                );
              }}
            >
              <Ionicons name="camera-outline" size={18} color={colors.primary} />
              <Text style={golfStyles.outlineButtonText}>Add a tee photo</Text>
            </Pressable>
            <Text style={[type.caption, { marginTop: spacing.xs, textAlign: "center" }]}>
              Photos are reviewed before they appear. Approved tee photos earn 25 points.
            </Text>
          </View>
        </ScrollView>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  imageCredit: { paddingHorizontal: spacing.page, paddingTop: spacing.xs },
  container: { flex: 1, backgroundColor: colors.background },
  viewer: { width: "100%", backgroundColor: "#1C1F1A", overflow: "hidden" },
  webview: { flex: 1, backgroundColor: "#1C1F1A" },
  viewerEmpty: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.lg, backgroundColor: "#E4E9E2" },
  viewerLoading: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  toggle: {
    position: "absolute",
    right: spacing.sm,
    top: spacing.sm,
    flexDirection: "row",
    backgroundColor: "rgba(20,20,20,0.6)",
    borderRadius: radii.control,
    padding: 2,
  },
  toggleBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radii.control },
  toggleOn: { backgroundColor: colors.primary },
  toggleText: { color: "#DADAD6", fontSize: 12, fontWeight: "700", letterSpacing: 1 },
  strip: { gap: 6, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  holeChip: {
    width: 44,
    height: 48,
    borderRadius: radii.chip,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  holeChipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  holeChipNum: { fontSize: 17, fontWeight: "300", color: colors.textPrimary },
  holeChipPar: { fontSize: 9, letterSpacing: 1, color: colors.textSecondary },
  modes: { gap: 6, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  modeBtn: {
    paddingHorizontal: 12,
    height: 34,
    borderRadius: radii.control,
    borderWidth: 1.5,
    borderColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  modeBtnOn: { backgroundColor: colors.primary },
  modeText: { fontSize: 13, fontWeight: "600", color: colors.primary },
  instrumentRow: { flexDirection: "row", paddingVertical: spacing.xs },
  instrument: { flex: 1, alignItems: "center", gap: 3 },
  instrumentDivider: { borderRightWidth: 1, borderRightColor: colors.hairline },
  teeRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 4 },
  teeDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1, borderColor: colors.hairline },
});
