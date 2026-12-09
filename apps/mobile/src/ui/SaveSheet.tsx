import React, { useEffect, useRef } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { skin } from "../skin";
import { colors, spacing, type, radii } from "./theme";
import {
  FREE_LIST_LIMIT,
  isListLimitError,
  useAddToList,
  useCreateList,
  useDeleteLog,
  useLists,
  useMyLogs,
  usePlaceListIds,
  useRemoveFromList,
  useSaveTripCourses,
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
  moveFromWant = false,
}: {
  visible: boolean;
  placeId: string;
  placeName: string;
  onClose: () => void;
  moveFromWant?: boolean;
}) {
  const router = useRouter();
  const { isPro } = usePurchases();
  const { data: logs, isFetching: logsFetching, refetch: refetchLogs } = useMyLogs();
  const { data: lists } = useLists();
  const { data: inLists, isError: membershipError, refetch: refetchMembership } = usePlaceListIds(visible ? placeId : undefined);
  const saveDefault = useSaveTripCourses();
  const remove = useDeleteLog();
  const addToList = useAddToList();
  const removeFromList = useRemoveFromList();
  const createList = useCreateList();

  const myLog = logs?.find((l) => l.place_id === placeId);
  const status = myLog?.status;
  const myLists = (lists ?? []).filter((l) => l.owner_id !== null);
  const busy = saveDefault.isPending || remove.isPending || addToList.isPending || removeFromList.isPending || createList.isPending;
  const listSet = new Set(inLists ?? []);

  const autoSaved = useRef(false);
  const refetched = useRef(false);
  const savingError = () => Alert.alert("Couldn’t save course", "Check your connection and try again.");
  const saveToWant = () => saveDefault.mutate([placeId], {
    onSuccess: () => {
      trackCourseEvent(placeId, "save");
      Haptics.selectionAsync().catch(() => {});
    },
    onError: savingError,
  });

  // Public editorial memberships are visible through RLS and do not count as saves.
  useEffect(() => {
    if (!visible) {
      autoSaved.current = false;
      refetched.current = false;
      return;
    }
    if (moveFromWant) return;
    if (!refetched.current) {
      refetched.current = true;
      void refetchLogs();
      return;
    }
    if (autoSaved.current || logsFetching || !logs || !lists || inLists === undefined) return;
    autoSaved.current = true;
    if (!myLog && !myLists.some((list) => listSet.has(list.id))) saveToWant();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, logsFetching, logs, lists, inLists, moveFromWant]);

  const toggleWant = () => {
    if (status === "visited" || busy) return;
    if (status === "want") remove.mutate({ placeId, status: "want" }, { onError: savingError });
    else saveToWant();
  };

  const addToShortlist = async (listId: string) => {
    if (!listSet.has(listId)) await addToList.mutateAsync({ listId, placeId });
    if (moveFromWant) {
      // Add first, so a failed move can never lose the saved course.
      await remove.mutateAsync({ placeId, status: "want" });
      onClose();
    }
    Haptics.selectionAsync().catch(() => {});
  };

  const toggleList = (listId: string) => {
    if (busy) return;
    if (!moveFromWant && listSet.has(listId)) {
      removeFromList.mutate({ listId, placeId }, { onError: savingError });
    } else {
      void addToShortlist(listId).catch(savingError);
    }
  };

  const newList = () => {
    if (busy || !lists) return;
    if (!isPro && myLists.length >= FREE_LIST_LIMIT) {
      onClose();
      router.push("/paywall");
      return;
    }
    Alert.prompt("New shortlist", "Name your shortlist", async (title) => {
      if (!title?.trim()) return;
      try {
        const listId = await createList.mutateAsync(title.trim());
        await addToShortlist(listId);
      } catch (e) {
        if (isListLimitError(e)) {
          onClose();
          router.push("/paywall");
        } else savingError();
      }
    });
  };

  const savedCount = (status === "want" ? 1 : 0) + myLists.filter((l) => listSet.has(l.id)).length;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
      <Pressable style={styles.backdrop} onPress={busy ? undefined : onClose} />
      <View style={styles.sheet}>
        <View style={styles.grabber} />
        <Text style={type.heading}>{moveFromWant ? "Change shortlist" : "Save course"}</Text>
        <Text style={[type.caption, { marginBottom: spacing.md }]} numberOfLines={1}>
          {placeName}
        </Text>

        <ScrollView style={{ maxHeight: 360 }}>
          {membershipError && (
            <Pressable style={styles.row} accessibilityRole="button" onPress={() => void refetchMembership()}>
              <Text style={type.caption}>Couldn’t load saved lists. Tap to try again.</Text>
            </Pressable>
          )}
          {status === "visited" ? (
            <View style={styles.row}>
              <Ionicons name="checkmark-done" size={22} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={type.body}>{skin.vocab.visited}</Text>
                <Text style={type.caption}>You've played it. Add it to a list to keep it on your radar.</Text>
              </View>
            </View>
          ) : (
            <Pressable style={styles.row} accessibilityRole={moveFromWant ? "button" : "checkbox"}
              accessibilityLabel={skin.vocab.wantTo} accessibilityState={{ checked: moveFromWant ? undefined : status === "want" }}
              onPress={moveFromWant ? onClose : toggleWant} disabled={!logs || busy}>
              <Ionicons
                name={status === "want" ? "checkbox" : "square-outline"}
                size={22}
                color={status === "want" ? colors.primary : colors.textSecondary}
              />
              <Ionicons name="bookmark" size={16} color={colors.accent} />
              <Text style={[type.body, { flex: 1 }]}>{skin.vocab.wantTo}</Text>
              {(saveDefault.isPending || remove.isPending) && <ActivityIndicator size="small" color={colors.primary} />}
            </Pressable>
          )}

          {myLists.map((l) => {
            const on = listSet.has(l.id);
            return (
              <Pressable key={l.id} style={styles.row} accessibilityRole={moveFromWant ? "button" : "checkbox"}
                accessibilityLabel={l.title} accessibilityState={{ checked: moveFromWant ? undefined : on }}
                onPress={() => toggleList(l.id)} disabled={!inLists || busy}>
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

          <Pressable style={styles.row} accessibilityRole="button" onPress={newList} disabled={busy || !lists}>
            <Ionicons name="add" size={22} color={colors.accent} />
            <Text style={[type.body, { color: colors.accent }]}>New shortlist</Text>
          </Pressable>
        </ScrollView>

        <Text style={[type.caption, { marginTop: spacing.sm }]}>
          {savedCount === 0 && status !== "visited"
            ? "Not saved"
            : `Saved to ${savedCount} ${savedCount === 1 ? "collection" : "collections"}`}
        </Text>
        <Pressable style={styles.done} accessibilityRole="button" onPress={onClose} disabled={busy}>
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
