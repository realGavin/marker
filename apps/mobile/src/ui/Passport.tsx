import React, { useRef, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { captureRef } from "react-native-view-shot";
import * as Sharing from "expo-sharing";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../skin";
import { BUTTON_H, colors, radii, spacing, type } from "./theme";
import { useAuth } from "../providers/auth";
import { useMyLogs, useMyRank, useProfile } from "../lib/data";
import { ShareCard } from "./ShareCard";

/**
 * The golfer's "passport": handle, collector rank badge, and the shareable
 * map card. Shown at the top of My Golf (V2) and on Profile.
 */
export function usePassport() {
  const { session } = useAuth();
  const { data: profile } = useProfile();
  const { data: rank } = useMyRank();
  const handle = profile?.handle ?? session?.user.email?.split("@")[0] ?? null;
  // only wear a badge once there's a collection behind it
  const badge = rank && rank.visited_count >= 3 ? `TOP ${rank.top_percent}%` : null;
  const name = profile?.display_name ?? (profile?.handle ? `@${profile.handle}` : (session?.user.email ?? null));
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
export function PassportCard() {
  const { data: logs } = useMyLogs();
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

  return (
    <View>
      <View ref={cardRef} collapsable={false}>
        <ShareCard logs={logs ?? []} handle={handle} badge={badge} />
      </View>
      <Pressable style={[styles.shareButton, sharing && { opacity: 0.6 }]} onPress={share} disabled={sharing}>
        <Ionicons name="share-outline" size={19} color="#FFF" />
        <Text style={styles.shareText}>{sharing ? "Preparing…" : "Share my card"}</Text>
      </Pressable>
      <Pressable
        style={styles.inviteButton}
        onPress={() =>
          Share.share({
            message: `I'm logging every one of my ${skin.vocab.places} on ${skin.vocab.appName}${handle ? ` — I'm @${handle}` : ""}. Get it and send me your card!`,
          }).catch(() => {})
        }
      >
        <Ionicons name="person-add-outline" size={18} color={colors.primary} />
        <Text style={styles.inviteText}>Invite friends</Text>
      </Pressable>
    </View>
  );
}

/** My Golf header strip: who you are, your rank, and a door to the share card. */
export function PassportStrip() {
  const { name, badge, topPercent } = usePassport();
  const [open, setOpen] = useState(false);
  return (
    <>
      <View style={styles.strip}>
        <View style={{ flex: 1 }}>
          <View style={styles.nameRow}>
            <Text style={[type.body, { fontWeight: "700", flexShrink: 1 }]} numberOfLines={1}>
              {name ?? "Your golf"}
            </Text>
            {badge && <RankBadge text={badge} />}
          </View>
          <Text style={type.caption} numberOfLines={1}>
            {badge ? `Top ${topPercent}% of collectors — keep going.` : `Your ${skin.vocab.place} map, ready to share.`}
          </Text>
        </View>
        <Pressable style={styles.stripShare} onPress={() => setOpen(true)} hitSlop={6} accessibilityLabel="Share your golf map">
          <Ionicons name="share-outline" size={16} color={colors.primary} />
          <Text style={styles.stripShareText}>Share</Text>
        </Pressable>
      </View>
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={type.heading}>Share your golf map</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={10} accessibilityLabel="Close">
              <Ionicons name="close" size={24} color={colors.textPrimary} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
            <Text style={[type.caption, { marginBottom: spacing.md }]}>Your collection, your rank, one card.</Text>
            <PassportCard />
          </ScrollView>
        </View>
      </Modal>
    </>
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
  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.page,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  nameRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  stripShare: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    height: 34,
    borderRadius: radii.chip,
    backgroundColor: colors.surface,
  },
  stripShareText: { color: colors.primary, fontSize: 14, fontWeight: "600" },
  sheet: { flex: 1, backgroundColor: colors.background, paddingHorizontal: spacing.page, paddingTop: spacing.lg },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.xs },
});
