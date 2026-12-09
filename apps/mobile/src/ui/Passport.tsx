import React, { useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Text } from "./Typography";
import { captureRef } from "react-native-view-shot";
import * as Sharing from "expo-sharing";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../skin";
import { BUTTON_H, colors, radii, spacing, type } from "./theme";
import { useMyLogs, useMyRank, useProfile } from "../lib/data";
import { EditorialGlass } from "./EditorialChrome";
import { ShareCard } from "./ShareCard";

/**
 * The golfer's "passport": handle, collector rank badge, and the shareable
 * map card. Shown at the top of My Golf (V2) and on Profile.
 */
export function usePassport() {
  const { data: profile } = useProfile();
  const { data: rank } = useMyRank();
  // Never fall back to the email: it would print part of it on a shared image.
  const handle = profile?.handle ?? null;
  // only wear a badge once there's a collection behind it
  const badge = rank && rank.visited_count >= 3 ? `TOP ${rank.top_percent}%` : null;
  const name = profile?.display_name ?? (profile?.handle ? `@${profile.handle}` : null);
  return { handle, badge, name, topPercent: rank?.top_percent ?? null };
}

export function RankBadge({ text }: { text: string }) {
  return (
    <View style={styles.rankBadge}>
      <Ionicons name="medal" size={12} color="#1A1A18" />
      <Text style={styles.rankBadgeText}>{text}</Text>
    </View>
  );
}

/** The map card plus "Share my card" (image) and "Invite friends" (text). */
export function PassportCard({ compact = false, cardFrame, shareStyle, inviteStyle, glassShare = false }: {
  compact?: boolean;
  cardFrame?: StyleProp<ViewStyle>;
  shareStyle?: StyleProp<ViewStyle>;
  inviteStyle?: StyleProp<ViewStyle>;
  glassShare?: boolean;
}) {
  const { data: logs, isError, refetch } = useMyLogs();
  const { handle, badge } = usePassport();
  const cardRef = useRef<View>(null);
  const [sharing, setSharing] = useState(false);

  const share = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const uri = await captureRef(cardRef, { format: "png", quality: 1, result: "tmpfile" });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: "image/png", dialogTitle: "Share your map" });
      } else {
        Alert.alert("Sharing unavailable", "Sharing isn't available on this device.");
      }
    } catch {
      Alert.alert("Couldn't share", "Something went wrong creating your card.");
    } finally {
      setSharing(false);
    }
  };

  if (!logs) {
    return (
      <View style={cardFrame}>
        {isError ? (
          <Pressable accessibilityRole="button" onPress={() => refetch()} style={styles.inviteButton}>
            <Text style={type.body}>Couldn’t load your card. Try again</Text>
          </Pressable>
        ) : <ActivityIndicator accessibilityLabel="Loading collector card" style={{ margin: spacing.lg }} />}
      </View>
    );
  }
  return (
    <View>
      <View style={cardFrame}>
        <View ref={cardRef} collapsable={false}>
          <ShareCard logs={logs} compact={compact} handle={handle} badge={badge} />
        </View>
      </View>
      <Pressable accessibilityRole="button"
        style={[compact ? styles.compactShare : styles.shareButton, glassShare && styles.glassShare, shareStyle, sharing && { opacity: 0.6 }]}
        onPress={share} disabled={sharing}>
        {glassShare && <EditorialGlass radius={24} />}
        <Ionicons name="share-outline" size={19} color={compact && !glassShare ? colors.primary : "#FFF"} />
        <Text style={[styles.shareText, compact && !glassShare && { color: colors.primary }, glassShare && styles.glassShareText]}>{sharing ? "Preparing…" : "Share my card"}</Text>
      </Pressable>
      {!compact && <Pressable
        accessibilityRole="button"
        accessibilityLabel="Invite friends"
        style={[styles.inviteButton, inviteStyle]}
        onPress={() =>
          Share.share({
            message: `I'm logging every one of my ${skin.vocab.places} on ${skin.vocab.appName}${handle ? ` — I'm @${handle}` : ""}. Get it and send me your card!`,
          }).catch(() => {})
        }
      >
        <Ionicons name="person-add-outline" size={18} color={colors.primary} />
        <Text style={styles.inviteText}>Invite friends</Text>
      </Pressable>}
    </View>
  );
}

const styles = StyleSheet.create({
  rankBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: colors.accentFill,
    borderRadius: radii.control,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  rankBadgeText: { fontSize: 11, fontWeight: "800", color: "#1A1A18", letterSpacing: 0.4 },
  shareButton: {
    flexDirection: "row",
    gap: spacing.xs,
    marginTop: spacing.md,
    height: BUTTON_H,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  shareText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  inviteButton: {
    flexDirection: "row",
    gap: spacing.xs,
    marginTop: spacing.sm,
    height: BUTTON_H,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  inviteText: { color: colors.primary, fontSize: 15, fontWeight: "700" },
  compactShare: { minHeight: 44, flexDirection: "row", gap: spacing.xs, alignItems: "center", alignSelf: "flex-end" },
  glassShare: { alignSelf: "stretch", minHeight: 48, justifyContent: "center", gap: spacing.sm },
  glassShareText: { fontWeight: "600" },
});
