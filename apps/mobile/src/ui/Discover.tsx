import React, { useMemo, useRef, useState, useDeferredValue } from "react";
import { Pressable, ScrollView, StyleSheet, View, Keyboard, useWindowDimensions } from "react-native";
import { Text, TextInput } from "./Typography";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { skin } from "../skin";
import { colors, radii, spacing, tripColors, type } from "./theme";
import {
  formatRating,
  pins,
  searchAll,
  type Pin,
  type SearchResult,
} from "../lib/pins";
import { useLists, useRatedPlaces } from "../lib/data";
import { PlacePhoto } from "./PlacePhoto";
import { CollectionCover, collectionPhotoCredits, collectionPhotoNotes, featuredCollection } from "./CollectionCover";
import { EditorialGlass, EditorialHeader, EditorialHero, EditorialStatusBar, useEditorialScrollChrome, useTabContentPadding } from "./EditorialChrome";
import { ExploreExperiences } from "./ExploreExperiences";
import { ExploreMapButton } from "./ExploreMapButton";
import { ExplorePhotoCredits, hasEditorialGuideArtwork } from "./ExploreGuidePhoto";
import { EditorialTripPhoto, editorialTripCovers, tripCoverImageNotes } from "./EditorialTripPhoto";
import { editorialGuides } from "../lib/editorial-guides";
import type { CourseExperienceTag } from "../lib/course-experiences";
import { isTripVisitorCourse, tripDestinationValue } from "../lib/trip-search";
import { useRequireSignIn } from "../providers/auth";
import type { ExploreFocusRequest as FocusRequest } from "./ExploreMap";

const exploreLeadPhoto = require("../../assets/editorial/misty-coastal-links-at-dawn.png");
const sonoranExploreCover = require("../../assets/explore/sonoran-desert-escape.jpg");
const catalogue = new Map(pins.map((pin) => [pin.slug, pin]));
const escapes = Object.entries(editorialTripCovers).flatMap(([slug, cover]) =>
  cover && skin.tripTemplates.some((idea) => idea.slug === slug)
    ? [{ slug, cover: slug === "scottsdale-winter" ? { ...cover, source: sonoranExploreCover } : cover }]
    : [],
);
/** Explore connects editorial destinations, course search and the course finder. */
export function Discover({
  onShowOnMap,
  onOpenMap,
  active,
}: {
  onShowOnMap: (focus: FocusRequest) => void;
  onOpenMap: () => void;
  active: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  // Ranking runs over 12.6k courses; defer it so typing never stutters.
  const deferredQuery = useDeferredValue(query);
  const results = useMemo(() => searchAll(deferredQuery, { tags: skin.pinFilters }), [deferredQuery]);
  const { data: lists } = useLists();
  const { data: rated } = useRatedPlaces();
  const requireSignIn = useRequireSignIn();
  const scroll = useRef<ScrollView>(null);
  const searchField = useRef<TextInput>(null);
  const { onCanvas, floatingActions, onHeroLayout, onScroll } = useEditorialScrollChrome();
  const { top } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const heroHeight = Math.max(305 + top, Math.min(height * 0.585, 560));
  const guideWidth = Math.min(width - spacing.page * 2 - 4, 460);
  const bottomPadding = useTabContentPadding();

  const favourites = useMemo(() => Object.entries(rated ?? {})
    .sort(([, a], [, b]) => b.avg - a.avg)
    .flatMap(([slug]) => {
      const pin = catalogue.get(slug);
      return pin && isTripVisitorCourse(pin) ? [pin] : [];
    }).slice(0, 8), [rated]);

  const curated = (lists ?? []).filter((l) => l.owner_id === null);
  const featuredList = curated.find((list) => list.slug === featuredCollection);

  const pick = (r: SearchResult) => {
    Keyboard.dismiss();
    setQuery("");
    if (r.kind === "place") router.push(`/place/${r.pin.slug}`);
    else if (r.kind === "city" || r.kind === "region") {
      router.push({ pathname: "/where-to-play", params: { region: tripDestinationValue(r) } });
    }
    else onShowOnMap({ kind: "tag", key: r.key });
  };
  const showExperience = (tag: CourseExperienceTag) =>
    router.push({ pathname: "/where-to-play", params: { experience: tag } });

  const courseCard = (p: Pin) => {
    const r = rated?.[p.slug];
    const meta = r ? `★ ${formatRating(r.avg)} · ${p.city ?? p.region}` : [p.city, p.region].filter(Boolean).join(", ");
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

  const search = query.trim().length > 0;

  return (
    <View style={styles.page}>
      <ScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: bottomPadding }}
        onScroll={onScroll}
        scrollEventThrottle={32}
      >
        <EditorialHero
          media={search ? undefined : (
            <Image source={exploreLeadPhoto} contentFit="cover" contentPosition={{ top: "60%" }}
              style={StyleSheet.absoluteFill} accessible={false} />
          )}
          neutralScrim
          onLayout={onHeroLayout}
          style={search ? styles.searchHero : { minHeight: heroHeight }}
        >
          <EditorialHeader title="marker." wordmark />
          <View style={styles.searchRow}>
            <View style={styles.heroSearch}>
              <EditorialGlass radius={15} />
              <Ionicons name="search-outline" size={19} color="#FFFFFF" />
              <TextInput
                ref={searchField}
                accessibilityLabel="Course or destination"
                style={styles.heroSearchInput}
                placeholder="Course or destination"
                placeholderTextColor="#E8EEEB"
                value={query}
                onChangeText={setQuery}
                onFocus={() => scroll.current?.scrollTo({ y: 0, animated: false })}
                returnKeyType="search"
                autoCorrect={false}
              />
              {query.length > 0 && (
                <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery("")} hitSlop={8}>
                  <Ionicons name="close-circle" size={18} color="#FFFFFF" />
                </Pressable>
              )}
            </View>
            <ExploreMapButton glass onPress={onOpenMap} />
          </View>
          {!search && (
            <View style={styles.heroMessage}>
              <Text style={styles.heroHeadline}>Play a life worth remembering.</Text>
              <View style={styles.heroSignOff}>
                <View style={styles.heroSignOffDash} accessible={false} />
                <Text style={styles.heroSignOffText}>from your friends at Marker Golf</Text>
              </View>
            </View>
          )}
        </EditorialHero>
        {search ? (
          <View style={styles.gutter}>
            {results.map((item, i) => (
              <Pressable key={`${item.kind}-${i}`} style={styles.resultRow} accessibilityRole="button" onPress={() => pick(item)}>
                <Ionicons
                  name={item.kind === "place" ? "golf-outline" : item.kind === "tag" ? "funnel-outline" : "location-outline"}
                  size={16}
                  color={tripColors.secondary}
                />
                <View style={styles.rowText}>
                  <Text style={styles.text}>
                    {item.kind === "place" ? item.pin.name :
                      item.kind === "city" ? `${item.city}, ${item.region}` :
                      item.kind === "region" ? item.regionName : item.label}
                  </Text>
                  <Text style={styles.meta}>
                    {item.kind === "place" ? [item.pin.city, item.pin.region].filter(Boolean).join(", ") :
                      item.kind === "tag" ? "Filter the map" : "Browse courses"}
                  </Text>
                </View>
              </Pressable>
            ))}
            {results.length === 0 && <Text style={styles.empty}>No matching courses or destinations.</Text>}
          </View>
        ) : (
          <>
            <View style={styles.guideSection}>
              <View style={styles.guideHeader}>
                <Text accessibilityRole="header" style={styles.guideHeading}>Find your next escape</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Browse all trip ideas"
                  onPress={() => router.navigate({ pathname: "/trips", params: { ideas: "1" } })}
                  style={styles.guideNext}>
                  <Ionicons name="arrow-forward-outline" size={20} color={tripColors.text} />
                </Pressable>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.guideRail}
                snapToInterval={guideWidth + 12}
                decelerationRate="fast"
              >
                {escapes.map(({ slug, cover }) => {
                  return (
                    <Pressable key={slug} style={[styles.guideTile, { width: guideWidth }]}
                      onPress={() => router.navigate({ pathname: "/trips", params: { template: slug } })}
                      accessibilityRole="button" accessibilityLabel={`${cover.title}, ${cover.region}`}
                      accessibilityHint="Opens the itinerary in Trips">
                      <EditorialTripPhoto cover={cover} style={styles.guidePhoto} />
                      <Text style={styles.guideTitle}>{cover.title}</Text>
                      <Text style={styles.guideSubtitle}>{cover.region}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
            <ExploreExperiences onSelect={showExperience} />

            <Pressable accessibilityRole="button" accessibilityLabel="Courses worth playing" onPress={() => router.push("/where-to-play")} style={styles.recommend}>
              <Text style={styles.guideHeading}>Courses worth playing</Text>
              <Ionicons name="arrow-forward" size={20} color={tripColors.text} />
            </Pressable>

          {favourites.length >= 3 && (
            <Section title="Golfer favourites" note="Rated by Marker golfers">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                {favourites.map(courseCard)}
              </ScrollView>
            </Section>
          )}

          {curated.length > 0 && (
            <View style={styles.collections}>
              <View style={styles.collectionsHeading}>
                <Text accessibilityRole="header" style={styles.collectionsTitle}>Editor’s collections</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Shortlists"
                  style={styles.shortlists}
                  onPress={() => {
                    if (requireSignIn("Sign in to open your saved courses and shortlists.")) {
                      router.push("/collection/lists");
                    }
                  }}
                >
                  <EditorialGlass radius={22} light />
                  <Ionicons name="bookmark-outline" size={17} color={tripColors.text} />
                  <Text style={styles.meta}>Shortlists</Text>
                </Pressable>
              </View>
              {featuredList && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${featuredList.title}, ${featuredList.itemCount} courses`}
                  style={styles.featuredCollection}
                  onPress={() => router.push(`/list/${featuredList.id}`)}
                >
                  <CollectionCover slug={featuredList.slug} height={320} />
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.collectionScrim]} />
                  <View style={styles.collectionCaption}>
                    <Text style={styles.featuredCollectionTitle}>{featuredList.title}</Text>
                    <Text style={styles.featuredCollectionCount}>{featuredList.itemCount} courses</Text>
                  </View>
                </Pressable>
              )}
              {curated.filter((list) => list.id !== featuredList?.id).map((list) => (
                <Pressable
                  key={list.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${list.title}, ${list.itemCount} courses`}
                  style={styles.editorialRow}
                  onPress={() => router.push(`/list/${list.id}`)}
                >
                  {list.slug && (
                    <View style={styles.collectionThumb}>
                      <CollectionCover slug={list.slug} height={96} />
                    </View>
                  )}
                  <View style={styles.rowText}>
                    <Text style={styles.collectionRowTitle}>{list.title}</Text>
                    <Text style={styles.meta}>{list.itemCount} courses</Text>
                  </View>
                  <Ionicons name="arrow-forward" size={20} color={tripColors.text} />
                </Pressable>
              ))}
            </View>
          )}

          <Text style={[type.caption, styles.footnote]}>
            Course and guide photos include aerial imagery. Styles come from each course's own terrain; "near the coast" and "desert
            climate" describe its location. Difficulty, length and green-fee bands are estimates.
          </Text>
          <View style={styles.gutter}>
            <ExplorePhotoCredits guides={editorialGuides.filter((guide) => !hasEditorialGuideArtwork(guide))} imageNotes={[...tripCoverImageNotes, ...(featuredList ? collectionPhotoNotes : [])]} additionalCredits={featuredList ? collectionPhotoCredits : undefined} />
          </View>
          </>
        )}
      </ScrollView>
      {active && <EditorialStatusBar onCanvas={onCanvas} />}
      {floatingActions && !search && (
        <View style={[styles.searchRow, styles.floatingSearchRow, { top: top + spacing.sm }]} pointerEvents="box-none">
          <Pressable accessibilityRole="button" accessibilityLabel="Search courses or destinations"
            style={styles.heroSearch}
            onPress={() => {
              scroll.current?.scrollTo({ y: 0, animated: false });
              searchField.current?.focus();
            }}>
            <EditorialGlass radius={15} />
            <Ionicons name="search-outline" size={19} color="#FFFFFF" />
            <Text numberOfLines={1} style={styles.floatingSearchText}>Course or destination</Text>
          </Pressable>
          <ExploreMapButton glass onPress={onOpenMap} />
        </View>
      )}

    </View>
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
  page: { flex: 1, backgroundColor: tripColors.background },
  searchHero: { paddingBottom: spacing.md },
  heroSearch: {
    flexDirection: "row", flex: 1, alignItems: "center", gap: 8,
    borderRadius: 15, minHeight: 46, paddingHorizontal: 12,
  },
  heroSearchInput: { flex: 1, minHeight: 44, fontSize: 16, fontWeight: "300", color: "#FFFFFF", paddingVertical: 6, paddingHorizontal: 0 },
  heroMessage: { marginTop: "auto", gap: spacing.sm, paddingHorizontal: spacing.page, paddingVertical: spacing.lg },
  floatingSearchRow: { position: "absolute", left: 0, right: 0 },
  floatingSearchText: { flexShrink: 1, fontSize: 16, fontWeight: "300", color: "#FFFFFF" },
  gutter: { paddingHorizontal: spacing.page },
  searchRow: { flexDirection: "row", alignItems: "stretch", gap: 10, paddingHorizontal: spacing.page },
  searchBox: {
    flexDirection: "row",
    flex: 1,
    alignItems: "center",
    gap: 9,
    backgroundColor: tripColors.surface,
    borderRadius: 12,
    paddingHorizontal: 13,
    minHeight: 46,
  },
  searchInput: { flex: 1, minHeight: 44, fontSize: 16, color: tripColors.text, paddingVertical: 6 },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 52,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
  },
  text: { color: tripColors.text, fontSize: 16 },
  empty: { color: tripColors.secondary, fontSize: 15, marginTop: spacing.md },
  heroHeadline: {
    ...type.editorialTitle, fontSize: 30, letterSpacing: -0.5, color: "#E4CB96", maxWidth: 280,
    textShadowColor: "rgba(0, 0, 0, 0.65)", textShadowRadius: 8, textShadowOffset: { width: 0, height: 1 },
  },
  heroSignOff: { alignSelf: "flex-end", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: spacing.sm },
  heroSignOffDash: { width: 26, height: 1, backgroundColor: "#F0F0F0" },
  heroSignOffText: { flexShrink: 1, textAlign: "right", color: "#F0F0F0", fontSize: 14, fontWeight: "500" },
  guideSection: { paddingTop: 7, paddingBottom: 24 },
  guideHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.page },
  guideHeading: { ...type.editorialTitle, flex: 1, fontSize: 23, color: tripColors.text },
  guideNext: { width: 44, height: 44, alignItems: "flex-end", justifyContent: "center" },
  rowText: { flex: 1, gap: 4 },
  meta: { color: tripColors.secondary, fontSize: 13 },
  editorialRow: {
    flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider,
  },
  guideRail: { gap: 12, paddingTop: 6, paddingHorizontal: spacing.page },
  guideTile: { gap: 2 },
  guidePhoto: { width: "100%", aspectRatio: 2.2, borderRadius: 14, backgroundColor: tripColors.divider, marginBottom: 1 },
  guideTitle: { ...type.editorialTitle, fontSize: 17, letterSpacing: -0.2 },
  guideSubtitle: { color: tripColors.secondary, fontSize: 13 },
  recommend: { minHeight: 58, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 8, marginHorizontal: spacing.page },
  sectionHead: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: spacing.page, marginBottom: spacing.sm + 2 },
  action: { fontSize: 14, fontWeight: "600", color: colors.accent },
  row: { gap: spacing.sm + 4, paddingHorizontal: spacing.page },
  card: { width: 220, backgroundColor: colors.surface, borderRadius: radii.card, overflow: "hidden" },
  cardPhoto: { height: 128, backgroundColor: "#E4E9E2" },
  cardBody: { padding: spacing.sm + 4, gap: 2 },
  cardTitle: { fontSize: 15, fontWeight: "600", color: colors.textPrimary },
  collections: { marginTop: spacing.section, marginHorizontal: spacing.page },
  collectionsHeading: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  collectionsTitle: { ...type.editorialTitle, flex: 1, fontSize: 23 },
  shortlists: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 11 },
  featuredCollection: { backgroundColor: "#26322F", borderRadius: 14, overflow: "hidden" },
  collectionScrim: { experimental_backgroundImage: "linear-gradient(180deg, transparent 35%, rgba(18, 20, 20, 0.88) 100%)" },
  collectionCaption: { position: "absolute", left: 16, right: 16, bottom: 17, gap: 4 },
  featuredCollectionTitle: { ...type.editorialTitle, fontSize: 29, lineHeight: 33, color: "#FFF", maxWidth: 250 },
  featuredCollectionCount: { color: "#F2F2F2", fontSize: 15 },
  collectionThumb: { width: 124 },
  collectionRowTitle: { color: tripColors.text, fontSize: 18, fontWeight: "600", letterSpacing: -0.25 },
  footnote: { fontSize: 11, paddingHorizontal: spacing.page, marginTop: spacing.xl, lineHeight: 15 },
});
