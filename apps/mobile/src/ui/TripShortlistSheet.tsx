import React, { useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../providers/auth";
import { useCreateTrip, useListItems, useLists, useMyLogs } from "../lib/data";
import { EditorialGlass } from "./EditorialChrome";
import { CourseThumbnail } from "./TripPhoto";
import { Text } from "./Typography";
import { spacing, tripColors, type } from "./theme";

const wantList = "want-to-play";
const shortlistLimit = 100;

export function TripShortlistSheet({ onClose, onOpenShortlists, onDraftCreated }: {
  onClose: () => void;
  onOpenShortlists: () => void;
  onDraftCreated: (id: string) => void;
}) {
  const { bottom } = useSafeAreaInsets();
  const { session } = useAuth();
  const lists = useLists();
  const logs = useMyLogs();
  const createTrip = useCreateTrip();
  const submitting = useRef(false);
  const [selection, setSelection] = useState<string>();
  const [excluded, setExcluded] = useState<string[]>([]);
  const [failure, setFailure] = useState("");

  const mine = (lists.data ?? []).filter((list) => list.owner_id === session?.user.id);
  const wanted = (logs.data ?? []).filter((log) => log.status === "want").map((log) => log.place);
  const choices = [
    ...mine.map(({ id, title, itemCount }) => ({ id, title, count: itemCount })),
    { id: wantList, title: "Want to play", count: wanted.length },
  ];
  const options = choices.filter(({ count }) => count > 0);
  const selected = options.find(({ id }) => id === selection);
  const items = useListItems(selected?.id === wantList ? "" : selected?.id ?? "");
  const courses = selected?.id === wantList ? wanted : (items.data ?? []).map(({ place }) => place);
  const slugs = [...new Set(courses.map(({ slug }) => slug))].filter((slug) => !excluded.includes(slug));
  const pending = createTrip.isPending;
  const loading = lists.isPending || logs.isPending;
  const broken = lists.isError || logs.isError;
  const close = () => {
    if (!submitting.current) onClose();
  };
  const choose = (id: string) => {
    setSelection(id === selection ? undefined : id);
    setExcluded([]);
    setFailure("");
  };
  const toggleCourse = (slug: string) => setExcluded((current) =>
    current.includes(slug) ? current.filter((value) => slug !== value) : [...current, slug],
  );

  const createDraft = async () => {
    if (submitting.current || !selected || slugs.length === 0 || slugs.length > shortlistLimit) return;
    submitting.current = true;
    setFailure("");
    try {
      const id = await createTrip.mutateAsync({
        title: selected.id === wantList ? "Golf trip" : selected.title,
        itinerary: { summary: "", days: [{ day: 1, note: "", places: [] }] },
        shortlisted: slugs,
      });
      onDraftCreated(id);
    } catch {
      setFailure("Couldn’t create a trip draft. Check your connection and try again.");
    } finally {
      submitting.current = false;
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.backdrop} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onPress={close} />
      <View style={[styles.sheet, { paddingBottom: Math.max(bottom, 16) }]} accessibilityViewIsModal onAccessibilityEscape={close}>
        <View style={styles.grabber} />
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.title}>Start from a shortlist</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close shortlist picker" onPress={close} disabled={pending} style={styles.close}>
            <EditorialGlass radius={22} light />
            <Ionicons name="close" size={20} color={tripColors.text} />
          </Pressable>
        </View>
        {broken ? (
          <Pressable accessibilityRole="button" style={styles.message} onPress={() => { void lists.refetch(); void logs.refetch(); }}>
            <Text style={styles.hint}>Couldn’t load shortlists. Tap to try again.</Text>
          </Pressable>
        ) : loading ? (
          <ActivityIndicator color={tripColors.text} style={styles.message} />
        ) : options.length === 0 ? (
          <View style={styles.message}>
            <Text style={styles.hint}>Save a course in Explore, or add courses to a named shortlist to start a draft here.</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Open shortlists" style={styles.openLists} onPress={onOpenShortlists}>
              <Text style={styles.label}>Open shortlists</Text>
              <Ionicons name="arrow-forward" size={18} color={tripColors.text} />
            </Pressable>
          </View>
        ) : (
          <>
            <ScrollView style={styles.options} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.optionContent}>
              {options.map((list) => {
                const active = list.id === selection;
                return (
                  <View key={list.id} style={styles.option}>
                    <Pressable accessibilityRole="button" accessibilityLabel={`${list.title}, ${list.count} ${list.count === 1 ? "course" : "courses"}`}
                      accessibilityState={{ selected: active }} onPress={() => choose(list.id)} disabled={pending} style={styles.optionButton}>
                      {list.id === wantList ? <CourseThumbnail slug={wanted[0].slug} /> : <ShortlistCover id={list.id} />}
                      <View style={styles.listLabel}>
                        <Text style={styles.label}>{list.title}</Text>
                        <Text style={styles.hint}>{list.count} {list.count === 1 ? "course" : "courses"}</Text>
                      </View>
                      <Ionicons name={active ? "checkmark-circle" : "ellipse-outline"} size={22} color={active ? tripColors.accent : tripColors.secondary} />
                    </Pressable>
                    {active && list.id !== wantList && items.isError ? (
                      <Pressable accessibilityRole="button" style={styles.message} onPress={() => void items.refetch()}>
                        <Text style={styles.hint}>Couldn’t load these courses. Tap to try again.</Text>
                      </Pressable>
                    ) : active && list.id !== wantList && items.isPending ? (
                      <ActivityIndicator style={styles.message} color={tripColors.text} />
                    ) : active && (
                      <View style={styles.previews}>
                        {courses.map((course) => {
                          const included = !excluded.includes(course.slug);
                          return (
                            <Pressable key={course.slug} accessibilityRole="checkbox" accessibilityState={{ checked: included }}
                              accessibilityLabel={course.name} style={styles.preview} disabled={pending} onPress={() => toggleCourse(course.slug)}>
                              <CourseThumbnail slug={course.slug} width={48} height={34} />
                              <Text style={styles.previewText}>{course.name}</Text>
                              <Ionicons name={included ? "checkmark" : "add"} size={18} color={tripColors.accent} />
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                );
              })}
            </ScrollView>
            <View style={styles.footer}>
              {!!failure && <Text accessibilityLiveRegion="polite" style={styles.error}>{failure}</Text>}
              {slugs.length > shortlistLimit && <Text style={styles.error}>Select up to {shortlistLimit} courses.</Text>}
              <Pressable accessibilityRole="button" style={[styles.create, (!slugs.length || slugs.length > shortlistLimit) && styles.disabled]}
                onPress={() => void createDraft()} disabled={pending || !slugs.length || slugs.length > shortlistLimit}>
                {pending ? <ActivityIndicator color="#FFF" /> : <Text style={styles.createText}>Create trip draft</Text>}
              </Pressable>
              <Text style={styles.hint}>Pick dates and days later</Text>
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}

function ShortlistCover({ id }: { id: string }) {
  const items = useListItems(id);
  const slug = items.data?.[0]?.place.slug;
  return slug ? <CourseThumbnail slug={slug} /> : (
    <View style={styles.coverPlaceholder} accessible={false}>
      <Ionicons name="bookmark-outline" size={20} color={tripColors.secondary} />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(17, 21, 21, 0.28)" },
  sheet: { maxHeight: "77%", borderTopLeftRadius: 27, borderTopRightRadius: 27, backgroundColor: tripColors.background, paddingHorizontal: spacing.page },
  grabber: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: "#B6BBC0", marginTop: 8, marginBottom: 9 },
  heading: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  title: { ...type.editorialTitle, fontSize: 25, flex: 1 },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  message: { paddingVertical: 18 },
  openLists: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginTop: 8 },
  options: { flexShrink: 1 },
  optionContent: { paddingBottom: 5 },
  option: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider },
  optionButton: { flexDirection: "row", alignItems: "center", gap: 11, minHeight: 68, paddingVertical: 9 },
  listLabel: { flex: 1, gap: 2 },
  label: { color: tripColors.text, fontSize: 17, fontWeight: "600" },
  hint: { fontSize: 14, color: tripColors.secondary },
  coverPlaceholder: { width: 83, height: 55, borderRadius: 9, backgroundColor: tripColors.divider, alignItems: "center", justifyContent: "center" },
  previews: { gap: 2, paddingLeft: 18, paddingBottom: 8 },
  preview: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  previewText: { flex: 1, fontSize: 14, color: tripColors.text },
  footer: { alignItems: "center", gap: 8, paddingTop: 12 },
  create: { alignSelf: "stretch", minHeight: 50, padding: 10, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: tripColors.text },
  createText: { fontSize: 17, fontWeight: "600", color: "#FFF" },
  disabled: { opacity: 0.45 },
  error: { fontSize: 14, color: "#963C2A", alignSelf: "stretch" },
});
