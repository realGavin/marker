import React, { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth, useRequireSignIn } from "../providers/auth";
import { useCreateTrip, useListItems, useLists, useMyLogs } from "../lib/data";
import type { Pin } from "../lib/pins";
import { toggleTripStartCourse } from "../lib/trip-search";
import { EditorialGlass, EditorialGlassProvider } from "./EditorialChrome";
import { CourseThumbnail } from "./TripPhoto";
import { TripStartResults } from "./TripStartResults";
import { Text, TextInput } from "./Typography";
import { spacing, tripColors, type } from "./theme";

const wantList = "want-to-play";
const shortlistLimit = 100;

export function TripPlanningSheet({ visible, onVisibilityChange }: {
  visible: boolean;
  onVisibilityChange: (visible: boolean) => void;
}) {
  const router = useRouter();
  const { bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { session } = useAuth();
  const requireSignIn = useRequireSignIn();
  const createTrip = useCreateTrip();
  const [shortlistOpen, setShortlistOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Pin[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const [draftError, setDraftError] = useState("");
  const searchInput = useRef<TextInput>(null);
  const submitting = useRef(false);
  const closing = useRef(false);
  const resumeSearch = useRef(false);
  const afterDismiss = useRef<(() => void) | undefined>(undefined);
  const hasResults = query.trim().length >= 2 || chosen.length > 0;
  const expanded = !shortlistOpen && (searchFocused || hasResults);

  useFocusEffect(useCallback(() => {
    if (resumeSearch.current) {
      resumeSearch.current = false;
      onVisibilityChange(true);
    }
  }, [onVisibilityChange]));

  const finishDismissal = () => {
    const next = afterDismiss.current;
    afterDismiss.current = undefined;
    closing.current = false;
    setShortlistOpen(false);
    setSearchFocused(false);
    setDraftError("");
    if (!resumeSearch.current) {
      setQuery("");
      setChosen([]);
    }
    next?.();
  };

  const dismiss = (next?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    afterDismiss.current = next;
    Keyboard.dismiss();
    onVisibilityChange(false);
    if (Platform.OS !== "ios") requestAnimationFrame(finishDismissal);
  };

  const close = () => {
    if (!submitting.current) dismiss();
  };

  const back = () => {
    if (!submitting.current && !closing.current) setShortlistOpen(false);
  };

  const createDraft = async (title: string, shortlisted?: string[]) => {
    if (submitting.current || closing.current) return;
    submitting.current = true;
    try {
      const id = await createTrip.mutateAsync({
        title,
        itinerary: { summary: "", days: [{ day: 1, note: "", places: [] }] },
        shortlisted,
      });
      dismiss(() => router.push({ pathname: "/trip/[id]", params: { id } }));
    } finally {
      submitting.current = false;
    }
  };

  const openShortlist = () => {
    if (closing.current || submitting.current) return;
    Keyboard.dismiss();
    if (session) setShortlistOpen(true);
    else dismiss(() => requireSignIn("Sign in to start a trip from your saved courses."));
  };

  const openCourse = (course: Pin) => {
    if (closing.current || submitting.current) return;
    resumeSearch.current = true;
    dismiss(() => router.push({ pathname: "/place/[slug]", params: { slug: course.slug } }));
  };

  const openRecommendations = (region: string) => dismiss(() => router.push({
    pathname: "/plan-trip",
    params: { region, courses: chosen.map(({ slug }) => slug).join(","), fromSheet: "1" },
  }));

  const startBlankTrip = async () => {
    if (closing.current || submitting.current) return;
    if (!session) {
      dismiss(() => requireSignIn("Sign in to save this trip."));
      return;
    }
    setDraftError("");
    Keyboard.dismiss();
    try {
      await createDraft("Golf trip");
    } catch {
      setDraftError("Couldn’t create a trip draft. Check your connection and try again.");
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={shortlistOpen ? back : close} onDismiss={finishDismissal}>
      <View style={styles.modal}>
        <Pressable style={styles.backdrop} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onPress={close} />
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.keyboardFrame} pointerEvents="box-none">
          <EditorialGlassProvider>
            <View style={[styles.sheet, !shortlistOpen && styles.chooserSheet, expanded && styles.expanded,
              { minHeight: expanded ? undefined : Math.round(height * 0.51), paddingBottom: searchFocused ? 12 : Math.max(bottom, 16) }]}
              accessibilityViewIsModal onAccessibilityEscape={close}>
              <View style={styles.grabber} />
              <View style={[styles.heading, !shortlistOpen && styles.chooserHeading, expanded && styles.searchHeading]}>
                {shortlistOpen && (
                  <Pressable accessibilityRole="button" accessibilityLabel="Back to trip planning" onPress={back}
                    disabled={createTrip.isPending} style={styles.close}>
                    <EditorialGlass radius={22} light />
                    <Ionicons name="chevron-back" size={21} color={tripColors.text} />
                  </Pressable>
                )}
                <Text accessibilityRole="header" style={[styles.title, !shortlistOpen && styles.chooserTitle]}>
                  {shortlistOpen ? "Use a shortlist" : "Plan a trip"}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close trip planning" onPress={close}
                  disabled={createTrip.isPending} style={styles.close}>
                  <EditorialGlass radius={22} light />
                  <Ionicons name="close" size={24} color={tripColors.text} />
                </Pressable>
              </View>
              {shortlistOpen ? (
                <TripShortlistPicker pending={createTrip.isPending} onCreateDraft={createDraft}
                  onOpenShortlists={() => dismiss(() => router.push("/collection/lists"))} />
              ) : (
                <>
                  <Pressable accessible={false} style={[styles.entry, styles.searchEntry]} onPress={() => searchInput.current?.focus()}>
                    <EditorialGlass radius={21} light />
                    <View pointerEvents="none" style={styles.entryTint} />
                    <Ionicons name="search-outline" size={22} color={tripColors.text} />
                    <TextInput ref={searchInput} style={styles.searchInput}
                      accessibilityLabel="Search a destination or course" placeholder="Search a destination or course"
                      placeholderTextColor={tripColors.secondary} value={query} onChangeText={setQuery}
                      onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
                      autoCorrect={false} returnKeyType="search" editable={!createTrip.isPending} />
                    {!!query && (
                      <Pressable accessibilityRole="button" accessibilityLabel="Clear search" style={styles.clear}
                        onPress={() => { setQuery(""); searchInput.current?.focus(); }}>
                        <Ionicons name="close-circle" size={18} color={tripColors.secondary} />
                      </Pressable>
                    )}
                  </Pressable>
                  <ScrollView style={styles.options} contentContainerStyle={styles.chooserActions}
                    keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
                    {hasResults ? (
                      <TripStartResults query={query} chosen={chosen} onChooseDestination={openRecommendations}
                        onViewCourse={openCourse} onToggleCourse={(course) => setChosen((current) => toggleTripStartCourse(current, course))} />
                    ) : (
                      <>
                        <Pressable accessibilityRole="button" accessibilityLabel="Use a shortlist" onPress={openShortlist}
                          disabled={createTrip.isPending} style={styles.entry}>
                          <EditorialGlass radius={21} light />
                          <View pointerEvents="none" style={styles.entryTint} />
                          <Ionicons name="bookmark-outline" size={22} color={tripColors.text} />
                          <Text style={styles.entryLabel}>Use a shortlist</Text>
                          <Ionicons name="chevron-forward" size={20} color={tripColors.text} />
                        </Pressable>
                        <Pressable accessibilityRole="button" accessibilityLabel="Start with a blank trip" disabled={createTrip.isPending}
                          style={styles.blankAction} onPress={() => void startBlankTrip()}>
                          <Text style={styles.hint}>Start with a blank trip</Text>
                          {createTrip.isPending && <ActivityIndicator color={tripColors.text} />}
                        </Pressable>
                      </>
                    )}
                    {!!draftError && <Text accessibilityLiveRegion="polite" style={styles.error}>{draftError}</Text>}
                  </ScrollView>
                </>
              )}
            </View>
          </EditorialGlassProvider>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function TripShortlistPicker({ pending, onCreateDraft, onOpenShortlists }: {
  pending: boolean;
  onCreateDraft: (title: string, courses: string[]) => Promise<void>;
  onOpenShortlists: () => void;
}) {
  const { session } = useAuth();
  const lists = useLists();
  const logs = useMyLogs();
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
  const loading = lists.isPending || logs.isPending;
  const broken = lists.isError || logs.isError;
  const choose = (id: string) => {
    setSelection(id === selection ? undefined : id);
    setExcluded([]);
    setFailure("");
  };
  const toggleCourse = (slug: string) => setExcluded((current) =>
    current.includes(slug) ? current.filter((value) => slug !== value) : [...current, slug],
  );

  const createDraft = async () => {
    if (pending || !selected || slugs.length === 0 || slugs.length > shortlistLimit) return;
    setFailure("");
    try {
      await onCreateDraft(selected.id === wantList ? "Golf trip" : selected.title, slugs);
    } catch {
      setFailure("Couldn’t create a trip draft. Check your connection and try again.");
    }
  };

  return (
    <>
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
    </>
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
  modal: { flex: 1, justifyContent: "flex-end" },
  keyboardFrame: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(17, 21, 21, 0.45)" },
  sheet: {
    maxHeight: "77%", borderTopLeftRadius: 32, borderTopRightRadius: 32, borderTopWidth: 1, borderTopColor: "#FFFFFF",
    backgroundColor: tripColors.background, paddingHorizontal: spacing.page, overflow: "hidden",
  },
  chooserSheet: {
    paddingHorizontal: spacing.md,
    experimental_backgroundImage: "linear-gradient(180deg, #E8E7E2 0%, #F5F6F7 27%, #F5F6F7 100%)",
  },
  expanded: { height: "90%", maxHeight: "90%" },
  grabber: { alignSelf: "center", width: 34, height: 4, borderRadius: 2, backgroundColor: "#A8AAA5", marginTop: 14, marginBottom: 17 },
  heading: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  chooserHeading: { marginTop: 7, marginBottom: 28, marginHorizontal: 4 },
  searchHeading: { marginBottom: 12 },
  title: { ...type.editorialTitle, fontSize: 25, flex: 1 },
  chooserTitle: { fontSize: 30 },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  chooserActions: { gap: 14, paddingTop: 14 },
  entry: { minHeight: 54, flexDirection: "row", alignItems: "center", paddingHorizontal: 17, paddingVertical: 10, gap: 13, borderRadius: 21, overflow: "hidden" },
  entryTint: {
    ...StyleSheet.absoluteFill, borderRadius: 21, backgroundColor: "rgba(54, 59, 64, 0.065)",
    borderWidth: 1, borderColor: "rgba(255, 255, 255, 0.75)",
  },
  entryLabel: { flex: 1, color: tripColors.text, fontSize: 16, fontWeight: "600" },
  searchEntry: { paddingVertical: 0, paddingRight: 8 },
  searchInput: { flex: 1, minHeight: 54, fontSize: 16, color: tripColors.text },
  clear: { minHeight: 44, width: 44, alignItems: "center", justifyContent: "center" },
  blankAction: { minHeight: 44, flexDirection: "row", gap: 8, alignItems: "center", paddingHorizontal: 17 },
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
