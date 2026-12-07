import React, { useRef } from "react";
import { Alert, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useUpsertLog } from "../lib/data";
import { useOpenCourseRating } from "./CourseRatingProvider";
import * as Haptics from "expo-haptics";
import { useRequireSignIn } from "../providers/auth";
import { Text } from "./Typography";
import { tripColors } from "./theme";

export function useMarkCoursePlayed() {
  const requireSignIn = useRequireSignIn();
  const log = useUpsertLog();
  const openRating = useOpenCourseRating();
  const saving = useRef(false);

  const mark = async (
    course: { id: string; name: string },
    options?: { onPlayed?: () => void; onRatingClose?: () => void },
  ) => {
    if (saving.current || !requireSignIn("Sign in to log courses you’ve played.")) return;
    saving.current = true;
    try {
      await log.mutateAsync({ placeId: course.id, status: "visited" });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      options?.onPlayed?.();
      openRating(course, { onClose: options?.onRatingClose });
    } catch {
      Alert.alert("Couldn’t log course", "Check your connection and try again.");
    } finally {
      saving.current = false;
    }
  };

  return {
    pending: log.isPending,
    mark,
    confirm: (course: { id: string; name: string }, onPlayed?: () => void) => {
      if (!requireSignIn("Sign in to log courses you’ve played.")) return;
      Alert.alert("Mark as played?", course.name, [
        { text: "Cancel", style: "cancel" },
        { text: "Mark as played", onPress: () => mark(course, { onPlayed }) },
      ]);
    },
  };
}

export function PlayedStatus({ name, played, disabled, onMark, style }: {
  name: string;
  played: boolean;
  disabled?: boolean;
  onMark: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  if (played) {
    return (
      <View style={[styles.indicator, style]} accessible accessibilityLabel={`Played, ${name}`}>
        <View style={[styles.pill, styles.played]}>
          <Ionicons name="checkmark" size={14} color="#37492B" />
          <Text style={styles.playedText}>Played</Text>
        </View>
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Mark played, ${name}`}
      disabled={disabled} onPress={onMark} style={[styles.button, style]}>
      <View style={styles.pill}>
        <Text style={styles.statusText}>Mark played</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  indicator: { minHeight: 38, alignItems: "flex-start", justifyContent: "center" },
  button: { minHeight: 44, alignItems: "flex-start", justifyContent: "center" },
  pill: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 24, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 14, borderWidth: 1, borderColor: "#C5C9CE" },
  played: { borderColor: "#E0E7D6", backgroundColor: "#E0E7D6" },
  playedText: { fontSize: 12, color: "#37492B" },
  statusText: { fontSize: 12, color: tripColors.secondary },
});
