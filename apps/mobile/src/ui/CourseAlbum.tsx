import React, { useRef, useState } from "react";
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { useBestHoleViews } from "../lib/holes";
import { resolveAssetUrl } from "../lib/viewer";
import { suppliedCourseAlbums, type CoursePhoto } from "./CourseAlbumAssets";
import { EditorialGlass, EditorialHero } from "./EditorialChrome";
import { PhotoCredits, type PhotoCredit } from "./PhotoCredits";
import { pebbleCoastCover, pebbleCoursePhoto, tripCoverSource } from "./TripPhoto";
import { Text } from "./Typography";
import { spacing } from "./theme";

const aerialCredit = {
  title: "Aerial imagery",
  author: "USDA NAIP via USGS",
  page: "https://catalog.data.gov/dataset/national-agriculture-imagery-program-naip-imagery",
  license: "Public domain",
};

const bandonPhoto: CoursePhoto = {
  key: "bandon-16",
  source: require("../../assets/trips/bandon-sixteenth.jpg"),
  label: "16th green",
  credit: {
    title: "16th green at Bandon Dunes",
    author: "Mwlloyd1216",
    page: "https://commons.wikimedia.org/wiki/File:Golfers_on_the_16th_green_at_Bandon_Dunes.jpg",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
};

export function CourseAlbum({ name, placeId, slug, height }: {
  name: string;
  placeId: string;
  slug: string;
  height: number;
}) {
  const { data: views } = useBestHoleViews(placeId);
  const [failed, setFailed] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const { width } = useWindowDimensions();
  const carousel = useRef<FlatList<CoursePhoto>>(null);

  const supplied = suppliedCourseAlbums[slug];
  const photos: CoursePhoto[] = [];
  const bandonLead = slug === "bandon-dunes-golf-resort-or";
  if (bandonLead) {
    if (supplied) photos.push(supplied.illustration);
    photos.push(bandonPhoto);
  }
  if (slug === pebbleCoursePhoto.slug) {
    photos.push({
      key: "pebble-18",
      source: pebbleCoursePhoto.source,
      label: "18th hole",
      credit: {
        title: "Pebble Beach 18th hole",
        author: pebbleCoursePhoto.author,
        page: pebbleCoursePhoto.page,
        license: "CC BY-SA 3.0",
        licenseUrl: pebbleCoursePhoto.license,
      },
    });
  }
  if (supplied?.reference && !supplied.reference.note) photos.push(supplied.reference);
  const cover = tripCoverSource(slug);
  if (cover) {
    photos.push(slug === pebbleCoastCover.slug ? {
      key: "pebble-coast",
      source: cover,
      label: "Pebble Beach coastline",
      credit: {
        title: "Pebble Beach coastline",
        author: pebbleCoastCover.author,
        page: pebbleCoastCover.page,
        license: "CC BY 3.0",
        licenseUrl: pebbleCoastCover.license,
      },
    } : { key: "aerial", source: cover, label: "Aerial view", credit: aerialCredit });
  }
  if (supplied?.reference?.note) photos.push(supplied.reference);
  // Use actual photos from the moderated public view. The supplied artwork
  // is listed separately and never used to depict a measured hole.
  for (const view of Object.values(views ?? {})) {
    if (view.source !== "drone" && view.source !== "photo") continue;
    const uri = resolveAssetUrl(view.asset_url);
    if (!uri || photos.some((photo) => photo.key === uri)) continue;
    photos.push({ key: uri, source: { uri }, label: view.source === "photo" ? "Photo by a golfer" : "Drone photo" });
    if (photos.length === (supplied && !bandonLead ? 23 : 24)) break;
  }
  if (supplied && !bandonLead) photos.push(supplied.illustration);
  const available = photos.filter((photo) => !failed.includes(photo.key));
  const selected = Math.min(active, Math.max(0, available.length - 1));
  const firstDot = Math.max(0, Math.min(selected - 2, available.length - 5));
  const move = (next: number) => {
    if (next < 0 || next >= available.length) return;
    setActive(next);
    carousel.current?.scrollToIndex({ index: next, animated: true });
  };

  return (
    <>
      {available.length > 0 ? (
        <View style={{ height }}>
          <FlatList
            ref={carousel}
            data={available}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialNumToRender={2}
            windowSize={3}
            keyExtractor={(photo) => photo.key}
            getItemLayout={(_, index) => ({ length: width, offset: index * width, index })}
            onMomentumScrollEnd={(event) => {
              setActive(Math.min(available.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.x / width))));
            }}
            renderItem={({ item, index }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open course photos for ${name}${available.length > 1 ? `, image ${index + 1} of ${available.length}` : ""}${item.note ? `, ${item.note}` : ""}`}
                accessibilityActions={available.length > 1 ? [
                  { name: "previous", label: "Previous photo" },
                  { name: "next", label: "Next photo" },
                ] : undefined}
                onAccessibilityAction={({ nativeEvent }) => move(index + (nativeEvent.actionName === "previous" ? -1 : 1))}
                style={{ width, height }}
                onPress={() => { setActive(index); setOpen(true); }}
              >
                <EditorialHero style={{ height }} media={
                  <Image
                    accessible={false}
                    source={item.source}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    onError={() => setFailed((keys) => keys.includes(item.key) ? keys : [...keys, item.key])}
                  />
                }>{null}</EditorialHero>
              </Pressable>
            )}
          />
          {available.length > 1 && (
            <View pointerEvents="none" accessible={false} style={styles.dots}>
              {available.slice(firstDot, firstDot + 5).map((photo, index) => (
                <View key={photo.key} style={[styles.dot, index + firstDot === selected && styles.dotSelected]} />
              ))}
            </View>
          )}
        </View>
      ) : (
        <View style={[styles.empty, { height }]}>
          <Ionicons name="flag-outline" size={32} color="#D7E0DB" />
        </View>
      )}
      {open && available.length > 0 && (
        <AlbumViewer photos={available} initialIndex={selected} onClose={(index) => {
          setOpen(false);
          setActive(index);
          carousel.current?.scrollToIndex({ index, animated: false });
        }} />
      )}
    </>
  );
}

function AlbumViewer({ photos, initialIndex, onClose }: {
  photos: readonly CoursePhoto[];
  initialIndex: number;
  onClose: (index: number) => void;
}) {
  const { width } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const album = useRef<FlatList<CoursePhoto>>(null);
  const [index, setIndex] = useState(initialIndex);
  const current = photos[index];
  const close = () => onClose(Math.min(index, photos.length - 1));
  const credits = new Map<string, PhotoCredit>();
  for (const { credit } of photos) {
    if (credit) credits.set(credit.page, credit);
  }
  const selectPhoto = (next: number) => {
    setIndex(next);
    album.current?.scrollToIndex({ index: next, animated: true });
  };

  return (
    <Modal visible animationType="fade" onRequestClose={close} supportedOrientations={["portrait"]}>
      <View accessibilityViewIsModal onAccessibilityEscape={close} style={[styles.viewer, { paddingTop: top, paddingBottom: bottom }]}>
        <StatusBar style="light" />
        <View style={styles.bar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close course photos" onPress={close} style={styles.close}>
            <EditorialGlass radius={22} />
            <Ionicons name="close" size={23} color="#FFFFFF" />
          </Pressable>
          <View style={styles.center}>
            <Text accessibilityRole="header" style={styles.heading}>Course photos</Text>
            {photos.length > 1 && <Text style={styles.caption}>{index + 1} of {photos.length}</Text>}
          </View>
          <View style={styles.close} />
        </View>
        <FlatList
          ref={album}
          data={photos}
          horizontal
          pagingEnabled
          initialScrollIndex={initialIndex}
          initialNumToRender={2}
          windowSize={3}
          keyExtractor={(photo) => photo.key}
          getItemLayout={(_, position) => ({ length: width, offset: position * width, index: position })}
          showsHorizontalScrollIndicator={false}
          style={styles.images}
          onMomentumScrollEnd={(event) => {
            setIndex(Math.min(photos.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.x / width))));
          }}
          renderItem={({ item }) => (
            <View style={[styles.slide, { width }]}>
              <Image
                accessibilityLabel={item.label}
                source={item.source}
                contentFit="contain"
                cachePolicy="memory-disk"
                style={StyleSheet.absoluteFill}
              />
            </View>
          )}
        />
        <Text style={styles.caption}>{current?.note ? `${current.note} · ${current.label}` : current?.label}</Text>
        {photos.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filmstrip} contentContainerStyle={styles.thumbnails}>
            {photos.map((photo, position) => (
              <Pressable key={photo.key} accessibilityRole="button" accessibilityLabel={photo.note ? `${photo.note}, ${photo.label}` : photo.label}
                accessibilityState={{ selected: index === position }} onPress={() => selectPhoto(position)}
                style={[styles.thumbnail, index === position && styles.selected]}>
                <Image accessible={false} source={photo.source} style={StyleSheet.absoluteFill} contentFit="cover" />
              </Pressable>
            ))}
          </ScrollView>
        )}
        <View style={styles.credits}><PhotoCredits credits={[...credits.values()]} onDark /></View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: "center", justifyContent: "center", backgroundColor: "#26322F" },
  dots: { position: "absolute", bottom: 18, right: spacing.page, flexDirection: "row", gap: 6, alignItems: "center" },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#FFFFFF80" },
  dotSelected: { backgroundColor: "#FFFFFF" },
  viewer: { flex: 1, backgroundColor: "#141716" },
  bar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: spacing.sm },
  center: { flex: 1, alignItems: "center" },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  heading: { color: "#FFFFFF", fontSize: 18, fontWeight: "500" },
  caption: { color: "#D7DEDB", fontSize: 13, textAlign: "center", paddingVertical: 4 },
  images: { flex: 1 },
  slide: { alignSelf: "stretch" },
  filmstrip: { flexGrow: 0 },
  thumbnails: { flexGrow: 1, justifyContent: "center", paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: 7, alignItems: "center" },
  thumbnail: { width: 62, height: 56, overflow: "hidden", borderRadius: 8, borderWidth: 2, borderColor: "transparent" },
  selected: { borderColor: "#C3A367" },
  credits: { alignItems: "center", paddingBottom: spacing.sm },
});
