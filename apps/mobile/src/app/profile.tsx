import React, { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { getSupabase } from "../lib/supabase";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { useAuth } from "../providers/auth";
import { usePurchases } from "../providers/purchases";
import { useFriendRequests, useFriends, useMyBlocks, useProfile, useUpdateProfile } from "../lib/data";
import { PassportCard, RankBadge, usePassport } from "../ui/Passport";
import { skin } from "../skin";
import { colors, spacing, type, radii } from "../ui/theme";
import { REWARD_RULES } from "@marker/skin-golf";
import { REWARD_KIND_LABELS, useMyRewards } from "../lib/rewards";
import { setTeePhotoPromptOptIn, useTeePhotoOptIn } from "../lib/tee-photo-prompt";

/**
 * Profile and settings (V2, decision 0004): opened from the account button in
 * every tab header instead of its own tab. Personal golf stats moved to My Golf.
 */
export default function ProfileScreen() {
  const router = useRouter();
  const { signOut } = useAuth();
  const { isPro, logOut } = usePurchases();
  const [deleting, setDeleting] = useState(false);

  const { name, badge, topPercent } = usePassport();
  const { data: blocks } = useMyBlocks();
  const { data: friends } = useFriends();
  const { data: friendRequests } = useFriendRequests();

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ padding: spacing.md, paddingBottom: spacing.xl * 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
        <Text style={[type.heading, { flexShrink: 1 }]} numberOfLines={1}>
          {name ?? "Your profile"}
        </Text>
        {badge && <RankBadge text={badge} />}
      </View>
      <Text style={[type.caption, { marginBottom: spacing.md }]}>
        {badge ? `You're in the top ${topPercent}% of collectors — keep going.` : `Your ${skin.vocab.place} map, ready to share.`}
      </Text>

      <PassportCard />

      <EditProfileRows />

      <RewardsCard />

      <TeePhotoNudgeRow />

      <Pressable style={styles.blockedRow} onPress={() => router.push("/paywall")} disabled={isPro}>
        <View style={{ flex: 1, paddingRight: spacing.sm }}>
          <Text style={type.body}>Marker Pro</Text>
          <Text style={type.caption}>
            {isPro ? "Active — thanks for supporting Marker." : "Trip Planner, unlimited lists and stats by state."}
          </Text>
        </View>
        {!isPro && <Ionicons name="chevron-forward" size={14} color={colors.textSecondary} />}
      </Pressable>

      {/* Always shown: it's also the only way to add a first friend. */}
      {(
        <Pressable style={styles.blockedRow} onPress={() => router.push("/friends")}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
            <Text style={type.caption}>{friends && friends.length > 0 ? "Friends" : "Add friends"}</Text>
            {friendRequests && friendRequests.length > 0 && (
              <View style={styles.requestDot}>
                <Text style={styles.requestDotText}>{friendRequests.length}</Text>
              </View>
            )}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text style={[type.caption, { color: colors.textSecondary }]}>{friends?.length ?? 0}</Text>
            <Ionicons name="chevron-forward" size={14} color={colors.textSecondary} />
          </View>
        </Pressable>
      )}

      {blocks && blocks.length > 0 && (
        <Pressable style={styles.blockedRow} onPress={() => router.push("/blocked")}>
          <Text style={type.caption}>Blocked accounts</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text style={[type.caption, { color: colors.textSecondary }]}>{blocks.length}</Text>
            <Ionicons name="chevron-forward" size={14} color={colors.textSecondary} />
          </View>
        </Pressable>
      )}

      <Pressable
        style={styles.signOut}
        onPress={() =>
          Alert.alert("Sign out?", undefined, [
            { text: "Cancel", style: "cancel" },
            { text: "Sign out", style: "destructive", onPress: signOut },
          ])
        }
      >
        <Text style={[type.caption, { color: colors.textSecondary }]}>Sign out</Text>
      </Pressable>

      <Pressable
        style={{ alignItems: "center", marginTop: spacing.md, opacity: deleting ? 0.5 : 1 }}
        disabled={deleting}
        onPress={() =>
          Alert.alert(
            "Delete account?",
            "This permanently deletes your account, logs, lists, and trips. It cannot be undone." +
              (isPro ? "\n\nYour Pro subscription is billed by Apple: cancel it in Settings → Apple ID → Subscriptions, or it keeps renewing." : ""),
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "Delete forever",
                style: "destructive",
                onPress: async () => {
                  const supabase = getSupabase();
                  if (!supabase || deleting) return;
                  setDeleting(true);
                  const { error } = await supabase.functions.invoke("delete-account");
                  if (error) {
                    setDeleting(false);
                    Alert.alert("Couldn't delete", "Please try again or contact support.");
                    return;
                  }
                  await logOut();
                  await signOut();
                },
              },
            ],
          )
        }
      >
        <Text style={[type.caption, { color: "#B4552D" }]}>{deleting ? "Deleting…" : "Delete account"}</Text>
      </Pressable>
    </ScrollView>
  );
}

/** Change display name and handle after onboarding (iOS prompt; the app ships on iOS). */
function EditProfileRows() {
  const { data: profile } = useProfile();
  const update = useUpdateProfile();
  const save = (patch: { handle?: string; display_name?: string | null }) =>
    update.mutate(patch, {
      onError: (e) => {
        const code = (e as { code?: string } | null)?.code;
        Alert.alert(code === "23505" ? "That handle is taken" : "Couldn't save", code === "23505" ? "Try another one." : "Check your connection and try again.");
      },
    });
  return (
    <View style={styles.editCard}>
      <Pressable
        style={styles.editRow}
        onPress={() =>
          Alert.prompt("Display name", "Shown on your profile.", (v) => save({ display_name: v.trim() || null }), "plain-text", profile?.display_name ?? "")
        }
      >
        <Text style={type.caption}>Name</Text>
        <Text style={[type.body, { flex: 1, textAlign: "right" }]} numberOfLines={1}>{profile?.display_name ?? "Add"}</Text>
        <Ionicons name="chevron-forward" size={14} color={colors.textSecondary} />
      </Pressable>
      <Pressable
        style={[styles.editRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline }]}
        onPress={() =>
          Alert.prompt(
            "Handle",
            "3–24 letters, numbers or underscores. It signs your share card.",
            (v) => {
              const h = v.trim().toLowerCase().replace(/^@/, "");
              if (!/^[a-z0-9_]{3,24}$/.test(h)) {
                Alert.alert("Not a valid handle", "Use 3–24 letters, numbers or underscores.");
                return;
              }
              if (h !== profile?.handle) save({ handle: h });
            },
            "plain-text",
            profile?.handle ?? "",
          )
        }
      >
        <Text style={type.caption}>Handle</Text>
        <Text style={[type.body, { flex: 1, textAlign: "right" }]} numberOfLines={1}>{profile?.handle ? `@${profile.handle}` : "Add"}</Text>
        <Ionicons name="chevron-forward" size={14} color={colors.textSecondary} />
      </Pressable>
    </View>
  );
}

/** Community rewards (my_rewards): points, level, progress to the next level. Hidden until the RPC answers. */
function RewardsCard() {
  const { data: r } = useMyRewards();
  if (!r) return null;
  const toNext = r.nextLevelAt != null ? Math.max(0, r.nextLevelAt - r.points) : null;
  return (
    <View style={styles.statsCard}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={type.heading}>Community points</Text>
        <Text style={type.label}>
          Level {r.level} · {r.levelName}
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: spacing.xs, marginTop: spacing.sm }}>
        <Text style={[type.numeral, { fontSize: 30 }]}>{r.points.toLocaleString("en-US")}</Text>
        <Text style={type.label}>pts</Text>
      </View>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.round(r.progress * 100)}%` }]} />
      </View>
      <Text style={type.caption}>
        {toNext != null ? `${toNext} pts to Level ${r.level + 1}` : "Top level — thanks for all you share."}
      </Text>
      {r.recent.length > 0 && (
        <View style={{ marginTop: spacing.sm }}>
          {r.recent.map((e, i) => (
            <View key={i} style={styles.rewardRow}>
              <Text style={[type.caption, { flex: 1, color: colors.textPrimary }]}>
                {REWARD_KIND_LABELS[e.kind] ?? e.kind}
              </Text>
              <Text style={type.caption}>+{e.points}</Text>
            </View>
          ))}
        </View>
      )}
      <Text style={[type.caption, { fontSize: 10, marginTop: spacing.sm }]}>
        {REWARD_RULES.map((rule) => `${rule.label} +${rule.points}`).join(" · ")}
      </Text>
    </View>
  );
}

/** Opt-in switch for the foreground tee-photo prompt (see lib/tee-photo-prompt.ts). */
function TeePhotoNudgeRow() {
  const optIn = useTeePhotoOptIn();
  if (optIn === "unknown") return null;
  return (
    <View style={[styles.blockedRow, { alignItems: "center" }]}>
      <View style={{ flex: 1, paddingRight: spacing.sm }}>
        <Text style={type.body}>Tee photo nudges</Text>
        <Text style={type.caption}>
          While the app is open, offer to add a photo when you're on a tee. Never shows distances.
        </Text>
      </View>
      <Switch
        value={optIn === "on"}
        onValueChange={(v) =>
          setTeePhotoPromptOptIn(v).then((state) => {
            if (v && state !== "on")
              Alert.alert("Location is off", "Turn on location for Marker in Settings to get tee photo nudges.");
          })
        }
        trackColor={{ false: "#DADAD6", true: colors.accentFill }}
        thumbColor="#FFF"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  editCard: { backgroundColor: colors.surface, borderRadius: radii.card, marginTop: spacing.lg, paddingHorizontal: spacing.md },
  editRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 12 },
  container: { flex: 1, backgroundColor: colors.background },
  statsCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  blockedRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.surface,
  },
  signOut: { alignItems: "center", marginTop: spacing.xl },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: "#E7E7E3",
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    overflow: "hidden",
  },
  progressFill: { height: 6, backgroundColor: colors.accentFill, borderRadius: 3 },
  rewardRow: {
    flexDirection: "row",
    paddingVertical: 3,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  requestDot: {
    backgroundColor: colors.accentFill,
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  requestDotText: { fontSize: 10, fontWeight: "800", color: "#1A1A18" },
});
