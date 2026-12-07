import React, { useEffect, useState } from "react";
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, TextInput } from "./Typography";
import { EditorialGlass } from "./EditorialChrome";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { skin } from "../skin";
import { colors, radii, spacing, tripColors, type } from "./theme";
import { ScoreRow } from "./ConditionScore";
import { useMyLogs, useReportCondition, useUpsertLog, type ConditionScore } from "../lib/data";
import { useNotePublic, useSetNotePublic } from "../lib/notes";

/**
 * "Share note anonymously" switch row (architecture §4.6,
 * `place_logs.note_public`). Controlled; callers decide when to write.
 */
function NotePublicToggle({ value, onChange }: { value: boolean; onChange: (next: boolean) => void }) {
  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1 }}>
        <Text style={type.body}>Share note anonymously</Text>
        <Text style={type.caption}>
          Let Marker use your note in the public course summary.
        </Text>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ false: "#DADAD6", true: colors.accentFill }} thumbColor="#FFF" />
    </View>
  );
}

const STAR_SIZE = 44;
const STAR_HALF = STAR_SIZE / 2;
/** 5 glyphs standing in for the same 10 discrete values the old 10-star row offered. */
const STAR_COUNT = 5;
const SHEET_RADIUS = 28;

/**
 * 5 stars, half-step taps. Backs the SAME 0-20 half-step storage scale the
 * rest of the app reads (place_logs.rating) — this only changes the tap
 * target, not the value space. Star `i` (1-5) spans storage values
 * (i-1)*4+2 (its left/half tap) through i*4 (its right/full tap), so the
 * five stars together still resolve to exactly {2,4,6,...,20}, the same ten
 * values the old ten-star row exposed.
 *
 * Hit-testing is NOT done by reading tap coordinates off the glyph — the
 * Ionicons glyph renders its own touchable text node smaller than the
 * Pressable around it, so `locationX` resolves against whichever frame the
 * tap landed in and the effective "half" boundary drifted well off 50%.
 * Instead each star is two absolutely-positioned, equal-width
 * Pressables (left = half value, right = full value) stacked over a single
 * `pointerEvents="none"` glyph that only ever renders, never receives
 * touches. The boundary between left/right is therefore always exactly
 * STAR_HALF, regardless of icon metrics or padding.
 *
 * hitSlop only grows the top/bottom of each half-star hit zone, never
 * left/right — a horizontal hitSlop would eat into the 4pt `gap` between
 * stars from both sides at once, so two neighboring Pressables would both
 * claim taps landing in that gap.
 */
export function StarRating({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (next: number | null) => void;
}) {
  return (
    <View style={styles.ratingRow}>
      {Array.from({ length: STAR_COUNT }, (_, i) => i + 1).map((star) => {
        const fullValue = star * 4;
        const halfValue = star * 4 - 2;
        const filled = value != null && value >= fullValue;
        const halfFilled = !filled && value != null && value >= halfValue;
        const iconName = filled ? "star" : halfFilled ? "star-half" : "star-outline";
        return (
          <View key={star} style={styles.starWrap}>
            <Ionicons name={iconName} size={27} color={colors.accent} pointerEvents="none" />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${halfValue / 2} out of 10`}
              accessibilityState={{ selected: value === halfValue }}
              hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
              style={[styles.starHitZone, { left: 0 }]}
              onPress={() => onChange(value === halfValue ? null : halfValue)}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${fullValue / 2} out of 10`}
              accessibilityState={{ selected: value === fullValue }}
              hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
              style={[styles.starHitZone, { left: STAR_HALF }]}
              onPress={() => onChange(value === fullValue ? null : fullValue)}
            />
          </View>
        );
      })}
    </View>
  );
}

export function PostVisitSheet({
  placeId,
  courseName,
  logOnSave = false,
  onClose,
}: {
  placeId: string;
  courseName: string;
  logOnSave?: boolean;
  onClose: () => void;
}) {
  const upsertLog = useUpsertLog();
  const reportCondition = useReportCondition();
  const { data: notePublic } = useNotePublic(placeId);
  const setNotePublic = useSetNotePublic();
  const { data: myLogs } = useMyLogs();
  const log = myLogs?.find((entry) => entry.place_id === placeId);
  const { height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const [draftRating, setDraftRating] = useState<number | null>();
  const [draftNote, setDraftNote] = useState<string>();
  const [draftSharing, setDraftSharing] = useState<boolean>();
  const [details, setDetails] = useState<"note" | "conditions" | null>(null);
  const [scores, setScores] = useState<Record<string, ConditionScore | undefined>>({});
  const [conditionNote, setConditionNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  const savedRating = log?.rating ?? null;
  const rating = draftRating === undefined ? savedRating : draftRating;
  const note = draftNote ?? log?.note ?? "";
  const sharePublic = draftSharing ?? notePublic === true;
  const ratingChanged = draftRating !== undefined && draftRating !== savedRating;
  const noteChanged = draftNote !== undefined && draftNote !== (log?.note ?? "");
  const sharingChanged = draftSharing !== undefined && draftSharing !== (notePublic === true);
  const reports = Object.entries(scores).filter(
    (entry): entry is [string, ConditionScore] => entry[1] !== undefined,
  );
  const canSave = logOnSave ? rating != null : ratingChanged || noteChanged || sharingChanged || reports.length > 0;

  useEffect(() => {
    const subscriptions = [
      Keyboard.addListener("keyboardWillShow", () => setKeyboardVisible(true)),
      Keyboard.addListener("keyboardDidShow", () => setKeyboardVisible(true)),
      Keyboard.addListener("keyboardWillHide", () => setKeyboardVisible(false)),
      Keyboard.addListener("keyboardDidHide", () => setKeyboardVisible(false)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);

  const save = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      if (logOnSave || ratingChanged || noteChanged) {
        await upsertLog.mutateAsync({
          placeId,
          status: "visited",
          rating: logOnSave || ratingChanged ? rating : undefined,
          note: noteChanged ? note.trim() || null : undefined,
        });
      }
    } catch {
      setSaving(false);
      Alert.alert("Couldn’t save", "Check your connection and try again.");
      return;
    }

    const changes: { label: string; result: Promise<unknown> }[] = reports.map(([kind, score]) => ({
      label: skin.conditionKinds.find((condition) => condition.key === kind)?.label ?? kind,
      result: reportCondition.mutateAsync({
        placeId,
        kind,
        score,
        // One note can be attributed to one condition.
        note: reports.length === 1 ? conditionNote.trim() || null : null,
      }),
    }));
    if (sharingChanged) {
      changes.push({
        label: "note-sharing preference",
        result: setNotePublic.mutateAsync({ placeId, isPublic: sharePublic }),
      });
    }
    const results = await Promise.allSettled(changes.map(({ result }) => result));
    const failed = changes.filter((_, index) => results[index]?.status === "rejected").map(({ label }) => label);
    setSaving(false);
    Haptics.notificationAsync(failed.length ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success)
      .catch(() => {});
    onClose();
    if (failed.length) Alert.alert("Some changes couldn’t be saved", failed.join(", "));
  };

  const close = () => {
    if (!saving) onClose();
  };
  const toggle = (panel: "note" | "conditions") => {
    Keyboard.dismiss();
    setDetails((current) => current === panel ? null : panel);
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={styles.modal} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Pressable
          accessible={false}
          style={styles.backdrop}
          onPress={() => keyboardVisible ? Keyboard.dismiss() : close()}
        />
        <View
          accessibilityViewIsModal
          style={[styles.sheet, { maxHeight: height * 0.84, marginBottom: Math.max(bottom, spacing.sm) }]}
        >
          <EditorialGlass light radius={SHEET_RADIUS} />
          <View style={styles.header}>
            <View style={styles.heading}>
              <Text accessibilityRole="header" style={styles.title}>Rate the course</Text>
              <Text style={styles.caption}>{courseName}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close rating" disabled={saving}
              style={styles.close} onPress={close}>
              <Ionicons name="close" size={20} color={tripColors.text} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            <View style={styles.rating}>
              <StarRating value={rating} onChange={setDraftRating} />
              <Text accessibilityLiveRegion="polite" style={styles.caption}>
                {rating != null ? `${rating / 2} / 10` : ratingChanged ? "Rating cleared" : "Choose a rating"}
              </Text>
            </View>

            <Pressable accessibilityRole="button" accessibilityState={{ expanded: details === "note" }}
              style={styles.detailRow} onPress={() => toggle("note")}>
              <Ionicons name="create-outline" size={17} color={tripColors.secondary} />
              <Text style={styles.detailLabel}>{note ? "Round note" : "Add a round note"}</Text>
              <Ionicons name={details === "note" ? "chevron-up" : "chevron-down"} size={14} color={tripColors.secondary} />
            </Pressable>
            {details === "note" && (
              <View style={styles.detailBody}>
                <TextInput accessibilityLabel="Round note" style={styles.noteInput} placeholder="How was the round?"
                  placeholderTextColor={tripColors.secondary} value={note} onChangeText={setDraftNote} multiline />
                <NotePublicToggle value={sharePublic} onChange={setDraftSharing} />
              </View>
            )}

            <Pressable accessibilityRole="button" accessibilityState={{ expanded: details === "conditions" }}
              style={styles.detailRow} onPress={() => toggle("conditions")}>
              <Ionicons name="flag-outline" size={17} color={tripColors.secondary} />
              <Text style={styles.detailLabel}>Course conditions</Text>
              <Ionicons name={details === "conditions" ? "chevron-up" : "chevron-down"} size={14} color={tripColors.secondary} />
            </Pressable>
            {details === "conditions" && (
              <View style={styles.detailBody}>
                {skin.conditionKinds.map(({ key, label }) => (
                  <ScoreRow key={key} label={label} value={scores[key]}
                    onChange={(next) => setScores((current) => ({ ...current, [key]: next }))} />
                ))}
                {reports.length === 1 && (
                  <TextInput accessibilityLabel="Public condition note" style={styles.noteInput}
                    placeholder="Add a public condition note (optional)" placeholderTextColor={tripColors.secondary}
                    value={conditionNote} onChangeText={setConditionNote} maxLength={200} multiline />
                )}
              </View>
            )}
          </ScrollView>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSave || saving, busy: saving }}
            style={[styles.button, (!canSave || saving) && styles.disabled]}
            disabled={!canSave || saving}
            onPress={save}
          >
            <Text style={styles.buttonText}>
              {saving ? "Saving…" : logOnSave ? "Save rating & log play" : "Save rating"}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(21, 25, 25, 0.2)" },
  sheet: {
    marginHorizontal: spacing.sm,
    borderRadius: SHEET_RADIUS,
    padding: spacing.page,
    shadowColor: "#202724",
    shadowOpacity: 0.14,
    shadowRadius: 26,
    shadowOffset: { width: 0, height: 8 },
  },
  header: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  heading: { flex: 1, gap: 3 },
  title: { ...type.editorialTitle, fontSize: 27, color: tripColors.text },
  caption: { ...type.caption, color: tripColors.secondary },
  close: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF66",
    alignItems: "center", justifyContent: "center",
  },
  body: { flexGrow: 0, flexShrink: 1 },
  rating: { alignItems: "center", paddingTop: spacing.sm, paddingBottom: spacing.md },
  ratingRow: { flexDirection: "row", gap: 4 },
  starWrap: { width: STAR_SIZE, height: STAR_SIZE, alignItems: "center", justifyContent: "center" },
  starHitZone: { position: "absolute", top: 0, width: STAR_HALF, height: STAR_SIZE },
  detailRow: {
    minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderColor: tripColors.divider,
    flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xs,
  },
  detailLabel: { ...type.body, flex: 1, color: tripColors.text },
  detailBody: { paddingBottom: spacing.sm },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm },
  noteInput: {
    marginTop: spacing.sm,
    minHeight: 64,
    borderRadius: radii.control,
    padding: spacing.sm,
    color: tripColors.text,
    backgroundColor: "#FFFFFF9C",
  },
  button: {
    marginTop: spacing.sm,
    minHeight: 48,
    padding: spacing.sm,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tripColors.text,
  },
  disabled: { backgroundColor: "#767C80" },
  buttonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600", textAlign: "center" },
});
