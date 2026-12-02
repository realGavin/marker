import React, { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../skin";
import { colors, spacing, type } from "./theme";
import { formatRating, nearest, pins, searchAll, stateName, type Pin, type SearchResult } from "../lib/pins";
import { useLists, useProfile, useRatedPlaces } from "../lib/data";
import { estimateDriveMinutes, formatDriveEstimate } from "../lib/decide";
import { PlacePhoto } from "./PlacePhoto";
import type { ExploreFocusRequest as FocusRequest } from "./ExploreMap";

/**
 * Collections Discover can honestly build: each is a pin tag the ETL derives
 * from open map and terrain data (course DNA, architecture §6.1). Nothing
 * here claims a view, a price or a ranking we don't have.
 */
const STYLE_COLLECTIONS: Array<{ tag: string; title: string }> = [
  { tag: "coastal", title: "Coastal" },
  { tag: "mountain", title: "Mountain" },
  { tag: "desert", title: "Desert" },
  { tag: "links", title: "Links-style" },
  { tag: "hilly", title: "Hilly" },
  { tag: "parkland", title: "Parkland" },
];

/** "Find your next round" shortcuts: each opens the map with that filter on. Price chips are stored bands, never prices. */
const QUICK_FILTERS = ["public", "easy", "hard", "short", "long", "price1", "price2", "wooded"];

const PICKS = 10;

/** Deterministic daily rotation so nationwide picks change day to day without a server. */
function dailyPicks(rows: Pin[], salt: string, n: number): Pin[] {
  let h = 2166136261;
  for (const c of `${new Date().toISOString().slice(0, 10)}:${salt}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const rand = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  const out: Pin[] = [];
  const pool = rows.slice();
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]!);
  return out;
}

/**
 * Explore → Discover mode (V2, decision 0004): for the golfer who doesn't
 * know what they're looking for yet. Search, "Where should I play?", courses
 * near you, style collections, editor's lists and quick filters. Built
 * entirely on-device from the bundled course directory plus public reads, so
 * it costs nothing per user and works for guests.
 */
export function Discover({ onShowOnMap }: { onShowOnMap: (f: FocusRequest) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const results = useMemo(() => searchAll(query, { tags: skin.pinFilters }), [query]);
  const { data: profile } = useProfile();
  const { data: lists } = useLists();
  const { data: rated } = useRatedPlaces();
  // One-shot location fix, used for this screen only and never stored.
  const [here, setHere] = useState<[number, number] | null>(null);
  const [locBusy, setLocBusy] = useState(false);
  const [locDenied, setLocDenied] = useState(false);

  const locate = async () => {
    setLocBusy(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        setLocDenied(true);
        return;
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setHere([loc.coords.latitude, loc.coords.longitude]);
    } finally {
      setLocBusy(false);
    }
  };

  const near = useMemo(() => (here ? nearest(here[0], here[1], PICKS) : []), [here]);
  // Scope for collections: near the golfer if they shared a location, else their home state, else nationwide.
  const homeRegion = profile?.home_region ?? null;
  const scopeLabel = here ? "near you" : homeRegion ? `in ${stateName(homeRegion)}` : "across the US";

  const collections = useMemo(() => {
    const ratedSlugs = rated ? new Set(Object.keys(rated)) : new Set<string>();
    const nearby = here ? nearest(here[0], here[1], 4000) : null;
    return STYLE_COLLECTIONS.map((c) => {
      let rows = pins.filter((p) => p.tags.includes(c.tag));
      if (nearby) {
        rows = nearby.filter((p) => p.tags.includes(c.tag)).slice(0, PICKS);
      } else {
        if (homeRegion) rows = rows.filter((p) => p.region === homeRegion);
        // golfer-rated courses first, then the daily rotation
        const top = rows.filter((p) => ratedSlugs.has(p.slug)).slice(0, 3);
        rows = [...top, ...dailyPicks(rows.filter((p) => !ratedSlugs.has(p.slug)), c.tag, PICKS - top.length)];
      }
      return { ...c, rows };
    }).filter((c) => c.rows.length >= 3);
  }, [here, homeRegion, rated]);

  const curated = (lists ?? []).filter((l) => l.owner_id === null);
  const quick = skin.pinFilters.filter((f) => QUICK_FILTERS.includes(f.key));

  const pick = (r: SearchResult) => {
    setQuery("");
    if (r.kind === "place") router.push(`/place/${r.pin.slug}`);
    else if (r.kind === "city") onShowOnMap({ kind: "point", lng: r.lng, lat: r.lat, zoom: 10 });
    else if (r.kind === "region") onShowOnMap({ kind: "point", lng: r.lng, lat: r.lat, zoom: 6 });
    else onShowOnMap({ kind: "tag", key: r.key });
  };

  const card = (p: Pin, extra?: string) => {
    const r = rated?.[p.slug];
    return (
      <Pressable key={p.slug} style={styles.card} onPress={() => router.push(`/place/${p.slug}`)}>
        <PlacePhoto slug={p.slug} height={96} style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }} />
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle} numberOfLines={2}>
            {p.name}
          </Text>
          <Text style={type.caption} numberOfLines={1}>
            {[p.city, p.region].filter(Boolean).join(", ")}
          </Text>
          {extra ? <Text style={[type.caption, { marginTop: 2 }]}>{extra}</Text> : null}
          {!extra && r ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 }}>
              <Ionicons name="star" size={11} color={colors.accent} />
              <Text style={type.caption}>{formatRating(r.avg)}</Text>
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color={colors.textSecondary} />
        <TextInput
          style={styles.searchInput}
          placeholder="Courses, cities, states…"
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
          contentContainerStyle={{ paddingHorizontal: spacing.md }}
          keyExtractor={(r, i) => `${r.kind}-${i}`}
          renderItem={({ item }) => (
            <Pressable style={styles.resultRow} onPress={() => pick(item)}>
              <Ionicons
                name={
                  item.kind === "place" ? "golf-outline" : item.kind === "tag" ? "funnel-outline" : "location-outline"
                }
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
                {item.kind === "place" ? (
                  <Text style={type.caption}>{[item.pin.city, item.pin.region].filter(Boolean).join(", ")}</Text>
                ) : item.kind !== "tag" ? (
                  <Text style={type.caption}>Show on map · {item.count} {skin.vocab.places}</Text>
                ) : (
                  <Text style={type.caption}>Filter the map · {item.count} {skin.vocab.places}</Text>
                )}
              </View>
            </Pressable>
          )}
          ListEmptyComponent={<Text style={[type.caption, { padding: spacing.md }]}>No matches.</Text>}
        />
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl * 2 }} keyboardShouldPersistTaps="handled">
          <Pressable style={styles.hero} onPress={() => router.push("/where-to-play")}>
            <Ionicons name="golf-outline" size={22} color="#FFF" />
            <View style={{ flex: 1 }}>
              <Text style={styles.heroTitle}>Where should I play?</Text>
              <Text style={styles.heroBody}>Ranked for your style, challenge and drive, with reasons.</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#FFF" />
          </Pressable>

          <Section
            title="Near you"
            action={here ? "Map" : undefined}
            onAction={here ? () => onShowOnMap({ kind: "point", lat: here[0], lng: here[1], zoom: 9 }) : undefined}
          >
            {here ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                {near.map((p) => card(p, formatDriveEstimate(estimateDriveMinutes(here[0], here[1], p.lat, p.lng))))}
              </ScrollView>
            ) : (
              <Pressable style={styles.locate} onPress={locate} disabled={locBusy}>
                {locBusy ? (
                  <ActivityIndicator color={colors.primary} />
                ) : (
                  <Ionicons name="locate" size={18} color={colors.primary} />
                )}
                <Text style={[type.body, { flex: 1 }]}>
                  {locDenied ? "Location is off. Turn it on in Settings to see courses near you." : "Show courses near me"}
                </Text>
              </Pressable>
            )}
          </Section>

          {collections.map((c) => (
            <Section
              key={c.tag}
              title={`${c.title} ${scopeLabel}`}
              action="See all"
              onAction={() => onShowOnMap({ kind: "tag", key: c.tag })}
            >
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                {c.rows.map((p) => card(p))}
              </ScrollView>
            </Section>
          ))}

          {curated.length > 0 && (
            <Section title="Editor's lists">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                {curated.map((l) => (
                  <Pressable key={l.id} style={styles.listCard} onPress={() => router.push(`/list/${l.id}`)}>
                    <Ionicons name="ribbon" size={18} color={colors.accent} />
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

          <Section title="Find your next round">
            <View style={styles.chips}>
              {quick.map((f) => (
                <Pressable key={f.key} style={styles.chip} onPress={() => onShowOnMap({ kind: "tag", key: f.key })}>
                  <Text style={styles.chipText}>{f.group === "price" ? `${f.label} green fees` : f.label}</Text>
                </Pressable>
              ))}
            </View>
          </Section>

          <Text style={[type.caption, styles.footnote]}>
            Styles, difficulty and length are derived from open map and terrain data; green-fee bands are
            approximate. Picks rotate daily. Photos are aerial imagery.
          </Text>
        </ScrollView>
      )}
    </View>
  );
}

function Section({
  title,
  action,
  onAction,
  children,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={{ marginTop: spacing.lg }}>
      <View style={styles.sectionHead}>
        <Text style={[type.heading, { flex: 1 }]} numberOfLines={1}>
          {title}
        </Text>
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
    borderRadius: 3,
    paddingHorizontal: spacing.md,
    height: 44,
    borderWidth: 1,
    borderColor: colors.hairline,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.textPrimary },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  hero: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: 4,
    backgroundColor: colors.primary,
  },
  heroTitle: { color: "#FFF", fontSize: 17, fontWeight: "700" },
  heroBody: { color: "#FFF", opacity: 0.85, fontSize: 13, marginTop: 2 },
  sectionHead: { flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.md, marginBottom: spacing.sm },
  action: { fontSize: 14, fontWeight: "700", color: colors.primary },
  row: { gap: spacing.sm, paddingHorizontal: spacing.md },
  card: {
    width: 168,
    backgroundColor: colors.surface,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.hairline,
    overflow: "hidden",
  },
  cardBody: { padding: spacing.sm },
  cardTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary },
  listCard: {
    width: 168,
    minHeight: 100,
    gap: 4,
    backgroundColor: colors.surface,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.hairline,
    padding: spacing.md,
  },
  locate: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    padding: spacing.md,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.surface,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, paddingHorizontal: spacing.md },
  chip: {
    paddingHorizontal: spacing.md,
    height: 34,
    borderRadius: 4,
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  chipText: { fontSize: 13, fontWeight: "600", color: colors.textPrimary },
  footnote: { fontSize: 10, paddingHorizontal: spacing.md, marginTop: spacing.xl },
});
