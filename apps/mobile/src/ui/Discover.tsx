import React, { useEffect, useMemo, useState, useDeferredValue } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, Alert, Linking } from "react-native";
import * as Location from "expo-location";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { TripTemplate } from "@marker/core";
import { skin } from "../skin";
import { colors, radii, spacing, type } from "./theme";
import {
  formatRating,
  nearest,
  pins,
  searchAll,
  stateName,
  countByTag,
  type Pin,
  type SearchResult,
} from "../lib/pins";
import { useLists, useProfile, useRatedPlaces } from "../lib/data";
import { estimateDriveMinutes, formatDriveEstimate } from "../lib/decide";
import { PlacePhoto } from "./PlacePhoto";
import type { ExploreFocusRequest as FocusRequest } from "./ExploreMap";

/**
 * "Explore by experience" tiles. Each is a pin tag with an honest meaning:
 * DNA style tags (links, coastal, mountain, desert, parkland) are derived from
 * the course's own land; setting tags say where it sits (near-coast = within
 * 3 km of the ocean coastline, arid = desert climate). A tile only shows when
 * enough courses in the area carry the tag. Decision 0005.
 */
const EXPERIENCES: Array<{ tag: string; title: string; icon: string }> = [
  { tag: "links", title: "Links-style", icon: "flag-outline" },
  { tag: "coastal", title: "Coastal", icon: "water-outline" },
  { tag: "mountain", title: "Mountain", icon: "triangle-outline" },
  { tag: "desert", title: "Desert", icon: "sunny-outline" },
  { tag: "parkland", title: "Parkland", icon: "leaf-outline" },
  { tag: "near-coast", title: "Near the coast", icon: "water-outline" },
  { tag: "arid", title: "Desert climate", icon: "sunny-outline" },
  { tag: "hilly", title: "Hilly", icon: "trending-up-outline" },
  { tag: "wooded", title: "Wooded", icon: "leaf-outline" },
  { tag: "open", title: "Wide open", icon: "expand-outline" },
  { tag: "windy", title: "Windy", icon: "flag-outline" },
  { tag: "short", title: "Short courses", icon: "time-outline" },
];

/** "Find your next round" chips; only those that match courses are shown. Price chips are stored bands. */
const QUICK_FILTERS = ["public", "easy", "hard", "short", "long", "price1", "price2", "price3"];

const AREA_KEY = "discover-area-v1";
type Area = { kind: "here" } | { kind: "state"; code: string };

/** State centroids + course counts from the bundled directory. */
const STATES: Array<{ code: string; name: string; count: number; lat: number; lng: number }> = (() => {
  const m = new Map<string, { n: number; lat: number; lng: number }>();
  for (const p of pins) {
    const e = m.get(p.region) ?? { n: 0, lat: 0, lng: 0 };
    e.n++;
    e.lat += p.lat;
    e.lng += p.lng;
    m.set(p.region, e);
  }
  return [...m.entries()]
    .map(([code, e]) => ({ code, name: stateName(code), count: e.n, lat: e.lat / e.n, lng: e.lng / e.n }))
    .sort((a, b) => a.name.localeCompare(b.name));
})();

/** Deterministic daily rotation, so picks change day to day without a server. */
function seeded(salt: string) {
  let h = 2166136261;
  for (const c of `${new Date().toISOString().slice(0, 10)}:${salt}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/**
 * Explore → Discover (V2, decisions 0004/0005). An editorial feed over the
 * course directory for a chosen area (near you, or a state):
 *   search · area · spotlight (trip idea) · near you · find your next round ·
 *   worth the drive · explore by experience · editor's lists · trip ideas
 * A course appears at most once in the feed. Built on-device from the bundled
 * directory plus public reads — no per-user cost, works for guests. Photos are
 * aerial imagery; we use no third-party course photography.
 */
export function Discover({ onShowOnMap }: { onShowOnMap: (f: FocusRequest) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  // Ranking runs over 12.6k courses; defer it so typing never stutters.
  const deferredQuery = useDeferredValue(query);
  const results = useMemo(() => searchAll(deferredQuery, { tags: skin.pinFilters }), [deferredQuery]);
  const { data: profile } = useProfile();
  const { data: lists } = useLists();
  const { data: rated } = useRatedPlaces();

  const [area, setArea] = useState<Area | null | undefined>(undefined); // undefined = loading
  const [here, setHere] = useState<[number, number] | null>(null);
  const [locBusy, setLocBusy] = useState(false);
  const [locDenied, setLocDenied] = useState(false);
  const [picker, setPicker] = useState(false);

  // Restore the chosen area; default to the golfer's home state.
  useEffect(() => {
    AsyncStorage.getItem(AREA_KEY)
      .then((v) => setArea(v ? (JSON.parse(v) as Area) : null))
      .catch(() => setArea(null));
  }, []);
  // "Near me" saved but location now unavailable: fall back to home state (or
  // anywhere) and say so, instead of a "Near you" header over a nationwide feed.
  const [hereFailed, setHereFailed] = useState(false);
  const homeArea: Area | null = profile?.home_region ? { kind: "state", code: profile.home_region } : null;
  const effectiveArea: Area | null = area?.kind === "here" && hereFailed ? homeArea : (area ?? homeArea);

  const chooseArea = (a: Area) => {
    setArea(a);
    AsyncStorage.setItem(AREA_KEY, JSON.stringify(a)).catch(() => {});
    setPicker(false);
  };

  // One-shot location fix, for this screen only, never stored. Re-fetched on
  // open when "Near me" is the area and permission was already granted.
  const locate = async (prompt: boolean) => {
    setLocBusy(true);
    try {
      const perm = prompt
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.getForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        setHereFailed(true);
        if (prompt) {
          setLocDenied(true);
          // A native alert shows above the area picker sheet too.
          Alert.alert(
            "Location is off",
            "Turn on location for Marker to see courses near you. It's only used on this device.",
            perm.canAskAgain
              ? [{ text: "OK" }]
              : [{ text: "Not now", style: "cancel" }, { text: "Open Settings", onPress: () => Linking.openSettings() }],
          );
        }
        return false;
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setHere([loc.coords.latitude, loc.coords.longitude]);
      setHereFailed(false);
      setLocDenied(false);
      return true;
    } catch {
      setHereFailed(true);
      if (prompt) Alert.alert("Couldn't find your location", "Try again in a moment, or pick a state instead.");
      return false;
    } finally {
      setLocBusy(false);
    }
  };
  useEffect(() => {
    if (effectiveArea?.kind === "here" && !here) locate(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveArea?.kind]);

  const pickNearMe = async () => {
    if (await locate(true)) chooseArea({ kind: "here" });
  };

  const state = effectiveArea?.kind === "state" ? STATES.find((s) => s.code === effectiveArea.code) : undefined;
  const nearMode = effectiveArea?.kind === "here" && !!here;
  const areaLabel = nearMode
    ? "Near you"
    : state
      ? state.name
      : effectiveArea?.kind === "here"
        ? locBusy ? "Finding you…" : "Near you"
        : "Anywhere in the US";
  const center: [number, number] | null = nearMode ? here : state ? [state.lat, state.lng] : null;

  const feed = useMemo(() => {
    const used = new Set<string>();
    const take = (rows: Pin[], n: number) => {
      const out: Pin[] = [];
      for (const p of rows) {
        if (out.length >= n) break;
        if (used.has(p.slug)) continue;
        used.add(p.slug);
        out.push(p);
      }
      return out;
    };
    const ratedSlugs = new Set(Object.keys(rated ?? {}));
    const inArea = nearMode
      ? nearest(here![0], here![1], 1500)
      : state
        ? pins.filter((p) => p.region === state.code)
        : pins;

    // 1. Spotlight: a trip idea, preferring one in the area, rotating daily.
    const pinBySlug = new Map(pins.map((p) => [p.slug, p]));
    const templates = skin.tripTemplates.filter((t) => t.placeSlugs.some((s) => pinBySlug.has(s)));
    const regionOf = (t: TripTemplate) => pinBySlug.get(t.placeSlugs.find((s) => pinBySlug.has(s))!)?.region;
    const local = templates.filter((t) => state && regionOf(t) === state.code);
    const pool = local.length ? local : templates;
    const spotlight = pool.length ? pool[Math.floor(seeded("spot")() * pool.length)]! : null;
    const spotlightPin = spotlight ? pinBySlug.get(spotlight.placeSlugs[0]!) ?? null : null;
    spotlight?.placeSlugs.forEach((s) => used.add(s));

    // 2. Near you: closest courses.
    const near = nearMode ? take(inArea, 8) : [];

    // 3. Worth the drive: 45 min – 2.5 h away (est.), golfer-rated first, then
    //    courses with a distinctive experience tag. In a state: golfer favourites.
    const distinctive = (p: Pin) => p.tags.some((t) => ["links", "coastal", "mountain", "desert", "near-coast", "hilly"].includes(t));
    let worth: Pin[] = [];
    let worthTitle = "Worth the drive";
    let worthNote = "45 min to 2½ h away (est.)";
    if (nearMode) {
      const band = inArea.filter((p) => {
        const m = estimateDriveMinutes(here![0], here![1], p.lat, p.lng);
        return m >= 45 && m <= 150;
      });
      const rand = seeded("worth");
      worth = take(
        [...band.filter((p) => ratedSlugs.has(p.slug)), ...band.filter((p) => !ratedSlugs.has(p.slug) && distinctive(p)).sort(() => rand() - 0.5)],
        8,
      );
    } else {
      worthTitle = "Golfer favourites";
      worthNote = "Rated by Marker golfers";
      worth = take(
        inArea
          .filter((p) => rated?.[p.slug])
          .sort((a, b) => (rated![b.slug]!.avg ?? 0) - (rated![a.slug]!.avg ?? 0)),
        8,
      );
    }
    if (worth.length < 3) worth = [];

    // 4. Experiences with enough courses in the area.
    const experiences = EXPERIENCES.map((e) => ({ ...e, count: inArea.filter((p) => p.tags.includes(e.tag)).length }))
      .filter((e) => e.count >= 3)
      .slice(0, 6);

    const trips = templates.filter((t) => t !== spotlight);
    return { spotlight, spotlightPin, near, worth, worthTitle, worthNote, experiences, trips };
  }, [nearMode, here, state, rated]);

  const curated = (lists ?? []).filter((l) => l.owner_id === null);
  const quick = skin.pinFilters.filter((f) => QUICK_FILTERS.includes(f.key) && (countByTag[f.key] ?? 0) > 0);

  const pick = (r: SearchResult) => {
    setQuery("");
    if (r.kind === "place") router.push(`/place/${r.pin.slug}`);
    else if (r.kind === "city") onShowOnMap({ kind: "point", lng: r.lng, lat: r.lat, zoom: 10 });
    else if (r.kind === "region") onShowOnMap({ kind: "point", lng: r.lng, lat: r.lat, zoom: 6 });
    else onShowOnMap({ kind: "tag", key: r.key });
  };
  const showTag = (key: string) =>
    onShowOnMap(
      center
        ? { kind: "tag", key, lng: center[1], lat: center[0], zoom: nearMode ? 8 : 6 }
        : { kind: "tag", key },
    );

  const courseCard = (p: Pin, extra?: string) => {
    const r = rated?.[p.slug];
    const meta = extra ?? (r ? `★ ${formatRating(r.avg)} · ${p.city ?? p.region}` : [p.city, p.region].filter(Boolean).join(", "));
    return (
      <Pressable key={p.slug} style={styles.card} onPress={() => router.push(`/place/${p.slug}`)}>
        <View style={styles.cardPhoto}>
          <PlacePhoto slug={p.slug} height={128} style={{ borderRadius: 0 }} />
        </View>
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle} numberOfLines={2}>
            {p.name}
          </Text>
          <Text style={type.caption} numberOfLines={1}>
            {meta}
          </Text>
        </View>
      </Pressable>
    );
  };

  if (area === undefined) return <View style={{ flex: 1 }} />;

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color={colors.textSecondary} />
        <TextInput
          style={styles.searchInput}
          placeholder="Find a course or destination"
          placeholderTextColor={colors.textSecondary}
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
        />
        {query.length > 0 && (
          <Pressable onPress={() => setQuery("")} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>

      {query.length > 0 ? (
        <FlatList
          keyboardShouldPersistTaps="handled"
          data={results}
          contentContainerStyle={{ paddingHorizontal: spacing.page }}
          keyExtractor={(r, i) => `${r.kind}-${i}`}
          renderItem={({ item }) => (
            <Pressable style={styles.resultRow} onPress={() => pick(item)}>
              <Ionicons
                name={item.kind === "place" ? "golf-outline" : item.kind === "tag" ? "funnel-outline" : "location-outline"}
                size={16}
                color={colors.textSecondary}
              />
              <View style={{ flex: 1 }}>
                <Text style={type.body} numberOfLines={1}>
                  {item.kind === "place"
                    ? item.pin.name
                    : item.kind === "city"
                      ? `${item.city}, ${item.region}`
                      : item.kind === "region"
                        ? item.regionName
                        : item.label}
                </Text>
                <Text style={type.caption}>
                  {item.kind === "place"
                    ? [item.pin.city, item.pin.region].filter(Boolean).join(", ")
                    : `${item.kind === "tag" ? "Filter the map" : "Show on map"} · ${item.count} ${skin.vocab.places}`}
                </Text>
              </View>
            </Pressable>
          )}
          ListEmptyComponent={<Text style={[type.caption, { padding: spacing.md }]}>No matches.</Text>}
        />
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl * 2 }} keyboardShouldPersistTaps="handled">
          {/* Area: what this feed is about, and a way to change it. */}
          <Pressable style={styles.area} onPress={() => setPicker(true)} accessibilityLabel="Change area">
            <Ionicons name={nearMode ? "navigate" : "location-outline"} size={15} color={colors.textPrimary} />
            <Text style={styles.areaText} numberOfLines={1}>
              {areaLabel}
            </Text>
            {locBusy ? (
              <ActivityIndicator size="small" color={colors.textSecondary} />
            ) : (
              <Text style={styles.areaChange}>Change</Text>
            )}
          </Pressable>

          {/* Spotlight: an editor's trip idea, big. */}
          {feed.spotlight && (
            <Pressable style={styles.spotlight} onPress={() => router.navigate({ pathname: "/trips", params: { template: feed.spotlight!.slug } })}>
              {feed.spotlightPin && <PlacePhoto slug={feed.spotlightPin.slug} height={210} style={{ borderRadius: 0 }} />}
              <View style={styles.spotlightBody}>
                <Text style={type.label}>Trip idea · {feed.spotlight.days} days</Text>
                <Text style={styles.spotlightTitle}>{feed.spotlight.title}</Text>
                <Text style={[type.body, { color: colors.textSecondary }]} numberOfLines={2}>
                  {feed.spotlight.description}
                </Text>
              </View>
            </Pressable>
          )}

          {nearMode ? (
            feed.near.length > 0 && (
              <Section title="Near you" action="Map" onAction={() => here && onShowOnMap({ kind: "point", lat: here[0], lng: here[1], zoom: 9 })}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                  {feed.near.map((p) => courseCard(p, formatDriveEstimate(estimateDriveMinutes(here![0], here![1], p.lat, p.lng))))}
                </ScrollView>
              </Section>
            )
          ) : (
            <Pressable style={styles.locate} onPress={() => (locDenied ? Linking.openSettings() : pickNearMe())} disabled={locBusy}>
              <Ionicons name="navigate-outline" size={18} color={colors.primary} />
              <Text style={[type.body, { flex: 1 }]}>
                {locDenied ? "Location is off. Turn it on in Settings to see courses near you." : "Show courses near me"}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
            </Pressable>
          )}

          <Section title="Find your next round">
            <Pressable style={styles.hero} onPress={() => router.push("/where-to-play")}>
              <View style={{ flex: 1 }}>
                <Text style={styles.heroTitle}>Where should I play?</Text>
                <Text style={styles.heroBody}>Ranked for your style, challenge and drive, with the reasons shown.</Text>
              </View>
              <Ionicons name="arrow-forward" size={20} color="#FFF" />
            </Pressable>
            {quick.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, { marginTop: spacing.sm }]}>
                {quick.map((f) => (
                  <Pressable key={f.key} style={styles.chip} onPress={() => showTag(f.key)}>
                    <Text style={styles.chipText}>{f.group === "price" ? `${f.label} green fees` : f.label}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </Section>

          {feed.worth.length > 0 && (
            <Section title={feed.worthTitle} note={feed.worthNote}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                {feed.worth.map((p) =>
                  courseCard(p, nearMode && here ? formatDriveEstimate(estimateDriveMinutes(here[0], here[1], p.lat, p.lng)) : undefined),
                )}
              </ScrollView>
            </Section>
          )}

          {feed.experiences.length > 0 && (
            <Section title="Explore by experience" note={nearMode ? "Within reach" : state ? `In ${state.name}` : undefined}>
              <View style={styles.tiles}>
                {feed.experiences.map((e) => (
                  <Pressable key={e.tag} style={styles.tile} onPress={() => showTag(e.tag)}>
                    <Ionicons name={e.icon as never} size={20} color={colors.accent} />
                    <Text style={styles.tileTitle}>{e.title}</Text>
                    <Text style={type.caption}>
                      {e.count} {skin.vocab.places}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </Section>
          )}

          {curated.length > 0 && (
            <Section title="Editor's collections">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                {curated.map((l) => (
                  <Pressable key={l.id} style={styles.listCard} onPress={() => router.push(`/list/${l.id}`)}>
                    <Ionicons name="ribbon-outline" size={20} color={colors.accent} />
                    <Text style={styles.cardTitle} numberOfLines={2}>
                      {l.title}
                    </Text>
                    <Text style={type.caption}>
                      {l.itemCount} {skin.vocab.places}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </Section>
          )}

          {feed.trips.length > 0 && (
            <Section title="Golf trip inspiration" action="Trips" onAction={() => router.navigate("/trips")}>
              <View style={{ paddingHorizontal: spacing.page, gap: spacing.sm }}>
                {feed.trips.map((t) => (
                  <Pressable key={t.slug} style={styles.tripRow} onPress={() => router.navigate({ pathname: "/trips", params: { template: t.slug } })}>
                    <PlacePhoto slug={t.placeSlugs[0]!} height={64} style={styles.tripThumb} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle} numberOfLines={1}>
                        {t.title}
                      </Text>
                      <Text style={type.caption} numberOfLines={2}>
                        {t.days} days · {t.placeSlugs.length} {skin.vocab.places}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
                  </Pressable>
                ))}
              </View>
            </Section>
          )}

          <Text style={[type.caption, styles.footnote]}>
            Photos are aerial imagery. Styles come from each course's own terrain; "near the coast" and "desert
            climate" describe its location. Difficulty, length and green-fee bands are estimates. Picks rotate daily.
          </Text>
        </ScrollView>
      )}

      <AreaPicker
        visible={picker}
        current={effectiveArea}
        onClose={() => setPicker(false)}
        onNearMe={pickNearMe}
        onState={(code) => chooseArea({ kind: "state", code })}
      />
    </View>
  );
}

function AreaPicker({
  visible,
  current,
  onClose,
  onNearMe,
  onState,
}: {
  visible: boolean;
  current: Area | null;
  onClose: () => void;
  onNearMe: () => void;
  onState: (code: string) => void;
}) {
  const [q, setQ] = useState("");
  const rows = STATES.filter((s) => !q || s.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <View style={styles.pickerHead}>
          <Text style={type.title}>Explore where?</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
            <Ionicons name="close" size={26} color={colors.textSecondary} />
          </Pressable>
        </View>
        <Pressable style={[styles.locate, { marginTop: 0 }]} onPress={onNearMe}>
          <Ionicons name="navigate" size={18} color={colors.primary} />
          <Text style={[type.body, { flex: 1 }]}>Near me</Text>
          {current?.kind === "here" && <Ionicons name="checkmark" size={18} color={colors.primary} />}
        </Pressable>
        <View style={[styles.searchBox, { marginTop: spacing.md }]}>
          <Ionicons name="search" size={18} color={colors.textSecondary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search states"
            placeholderTextColor={colors.textSecondary}
            value={q}
            onChangeText={setQ}
            autoCorrect={false}
          />
        </View>
        <FlatList
          data={rows}
          keyExtractor={(s) => s.code}
          contentContainerStyle={{ paddingHorizontal: spacing.page, paddingBottom: spacing.xl }}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <Pressable style={styles.resultRow} onPress={() => onState(item.code)}>
              <Text style={[type.body, { flex: 1 }]}>{item.name}</Text>
              <Text style={type.caption}>
                {item.count} {skin.vocab.places}
              </Text>
              {current?.kind === "state" && current.code === item.code && (
                <Ionicons name="checkmark" size={18} color={colors.primary} />
              )}
            </Pressable>
          )}
        />
      </View>
    </Modal>
  );
}

function Section({
  title,
  note,
  action,
  onAction,
  children,
}: {
  title: string;
  note?: string;
  action?: string;
  onAction?: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={{ marginTop: spacing.section }}>
      <View style={styles.sectionHead}>
        <View style={{ flex: 1 }}>
          <Text style={type.heading} numberOfLines={1}>
            {title}
          </Text>
          {note ? <Text style={type.caption}>{note}</Text> : null}
        </View>
        {action && onAction && (
          <Pressable onPress={onAction} hitSlop={8}>
            <Text style={styles.action}>{action} ›</Text>
          </Pressable>
        )}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.control,
    paddingHorizontal: spacing.md,
    height: 46,
    marginHorizontal: spacing.page,
    marginTop: spacing.sm,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.textPrimary },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  area: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginHorizontal: spacing.page,
    marginTop: spacing.md,
  },
  areaText: { fontSize: 15, fontWeight: "600", color: colors.textPrimary, flexShrink: 1 },
  areaChange: { fontSize: 14, fontWeight: "600", color: colors.accent },
  spotlight: {
    marginHorizontal: spacing.page,
    marginTop: spacing.md,
    borderRadius: radii.card,
    overflow: "hidden",
    backgroundColor: colors.surface,
  },
  spotlightBody: { padding: spacing.md, gap: 4 },
  spotlightTitle: { fontSize: 24, fontWeight: "700", color: colors.textPrimary, letterSpacing: -0.3 },
  hero: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    marginHorizontal: spacing.page,
    padding: spacing.md,
    borderRadius: radii.card,
    backgroundColor: colors.primary,
  },
  heroTitle: { color: "#FFF", fontSize: 17, fontWeight: "700" },
  heroBody: { color: "#FFF", opacity: 0.8, fontSize: 13, marginTop: 2 },
  sectionHead: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: spacing.page, marginBottom: spacing.sm + 2 },
  action: { fontSize: 14, fontWeight: "600", color: colors.accent },
  row: { gap: spacing.sm + 4, paddingHorizontal: spacing.page },
  card: { width: 220, backgroundColor: colors.surface, borderRadius: radii.card, overflow: "hidden" },
  cardPhoto: { height: 128, backgroundColor: "#E4E9E2" },
  cardBody: { padding: spacing.sm + 4, gap: 2 },
  cardTitle: { fontSize: 15, fontWeight: "600", color: colors.textPrimary },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm + 4, paddingHorizontal: spacing.page },
  tile: {
    width: "47%",
    flexGrow: 1,
    gap: 4,
    padding: spacing.md,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
  },
  tileTitle: { fontSize: 15, fontWeight: "600", color: colors.textPrimary, marginTop: 4 },
  listCard: {
    width: 180,
    minHeight: 108,
    gap: 6,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: spacing.md,
  },
  tripRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: spacing.sm,
  },
  tripThumb: { width: 64, borderRadius: radii.control },
  locate: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.page,
    marginTop: spacing.section,
    padding: spacing.md,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
  },
  chip: {
    paddingHorizontal: spacing.md,
    height: 36,
    borderRadius: radii.chip,
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  chipText: { fontSize: 13, fontWeight: "600", color: colors.textPrimary },
  pickerHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: spacing.page,
  },
  footnote: { fontSize: 11, paddingHorizontal: spacing.page, marginTop: spacing.xl, lineHeight: 15 },
});
