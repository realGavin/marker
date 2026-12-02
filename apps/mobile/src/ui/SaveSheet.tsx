import React, { useEffect, useRef } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { skin } from "../skin";
import { colors, spacing, type, radii } from "./theme";
import {
  FREE_LIST_LIMIT,
  useAddToList,
  useCreateList,
  useDeleteLog,
  useLists,
  useMyLogs,
  usePlaceListIds,
  useRemoveFromList,
  useUpsertLog,
} from "../lib/data";
import { usePurchases } from "../providers/purchases";
import { trackCourseEvent } from "../lib/events";

/**
 * One place to save a course (V2, decision 0004). "Want to play" is the
 * default collection: opening the sheet on an unsaved course puts it there,
 * then the golfer can tick any of their own lists too, or untick.
 *
 * Data model today: a course's place_log is EITHER played OR want-to-play
 * (one row per golfer per course). So a played course shows "Played" instead
 * of a Want-to-play checkbox, and lists are how to keep it on the radar. A
 * future `rounds` table lifts this (decision 0004, later steps).
 *
 * Callers gate on sign-in before opening it.
 */
export function SaveSheet({
  visible,
  placeId,
  placeName,
  onClose,
}: {
  visible: boolean;
  placeId: string;
  placeName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { isPro } = usePurchases();
  const { data: logs, isPending: logsPending } = useMyLogs();
  const { data: lists } = useLists();
  const { data: inLists } = usePlaceListIds(visible ? placeId : undefined);
  const upsert = useUpsertLog();
  const remove = useDeleteLog();
  const addToList = useAddToList();
  const removeFromList = useRemoveFromList();
  const createList = useCreateList();

  const myLog = logs?.find((l) => l.place_id === placeId);
  const status = myLog?.status;
  const myLists = (lists ?? []).filter((l) => l.owner_id !== null);
  const listSet = new Set(inLists ?? []);

  // Save into "Want to play" the moment the sheet opens on an unsaved course —
  // once per opening, and only after the golfer's log has loaded (so a played
  // course is never overwritten).
  const autoSaved = useRef(false);
  useEffect(() => {
    if (!visible) {
      autoSaved.current = false;
      return;
    }
    if (autoSaved.current || logsPending || !logs) return;
    autoSaved.current = true;
    if (!myLog) {
      upsert.mutate(
        { placeId, status: "want" },
        { onSuccess: () => trackCourseEvent(placeId, "save") },
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, logsPending, logs]);

  const toggleWant = () => {
    if (status === "visited") return;
    if (status === "want") remove.mutate(placeId);
    else upsert.mutate({ placeId, status: "want", note: myLog?.note ?? null }, { onSuccess: () => trackCourseEvent(placeId, "save") });
    Haptics.selectionAsync().catch(() => {});
  };

  const toggleList = (listId: string) => {
    if (listSet.has(listId)) removeFromList.mutate({ listId, placeId });
    else addToList.mutate({ listId, placeId });
    Haptics.selectionAsync().catch(() => {});
  };

  const newList = () => {
    if (!isPro && myLists.length >= FREE_LIST_LIMIT) {
      onClose();
      router.push("/paywall");
      return;
    }
    Alert.prompt("New list", "Name your list", async (title) => {
      if (!title?.trim()) return;
      try {
        const listId = await createList.mutateAsync(title.trim());
        addToList.mutate({ listId, placeId });
        Haptics.selectionAsync().catch(() => {});
      } catch {
        Alert.alert("Couldn't create list", "Please try again.");
      }
    });
  };

  const savedCount = (status === "want" ? 1 : 0) + myLists.filter((l) => listSet.has(l.id)).length;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.grabber} />
        <Text style={type.heading}>Save course</Text>
        <Text style={[type.caption, { marginBottom: spacing.md }]} numberOfLines={1}>
          {placeName}
        </Text>

        <ScrollView style={{ maxHeight: 360 }}>
          {status === "visited" ? (
            <View style={styles.row}>
              <Ionicons name="checkmark-done" size={22} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={type.body}>{skin.vocab.visited}</Text>
                <Text style={type.caption}>You've played it. Add it to a list to keep it on your radar.</Text>
              </View>
            </View>
          ) : (
            <Pressable style={styles.row} onPress={toggleWant} disabled={!logs}>
              <Ionicons
                name={status === "want" ? "checkbox" : "square-outline"}
                size={22}
                color={status === "want" ? colors.primary : colors.textSecondary}
              />
              <Ionicons name="bookmark" size={16} color={colors.accent} />
              <Text style={[type.body, { flex: 1 }]}>{skin.vocab.wantTo}</Text>
              {(upsert.isPending || remove.isPending) && <ActivityIndicator size="small" color={colors.primary} />}
            </Pressable>
          )}

          {myLists.map((l) => {
            const on = listSet.has(l.id);
            return (
              <Pressable key={l.id} style={styles.row} onPress={() => toggleList(l.id)} disabled={!inLists}>
                <Ionicons
                  name={on ? "checkbox" : "square-outline"}
                  size={22}
                  color={on ? colors.primary : colors.textSecondary}
                />
                <Ionicons name="list" size={16} color={colors.primary} />
                <Text style={[type.body, { flex: 1 }]} numberOfLines={1}>
                  {l.title}
                </Text>
              </Pressable>
            );
          })}

          <Pressable style={styles.row} onPress={newList}>
            <Ionicons name="add" size={22} color={colors.accent} />
            <Text style={[type.body, { color: colors.accent }]}>New list…</Text>
          </Pressable>
        </ScrollView>

        <Text style={[type.caption, { marginTop: spacing.sm }]}>
          {savedCount === 0 && status !== "visited"
            ? "Not saved"
            : `Saved to ${savedCount} ${savedCount === 1 ? "collection" : "collections"}`}
        </Text>
        <Pressable style={styles.done} onPress={onClose}>
          <Text style={styles.doneText}>Done</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: {
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
  },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.hairline,
    marginBottom: spacing.md,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  done: {
    marginTop: spacing.md,
    height: 48,
    borderRadius: radii.card,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  doneText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
});
