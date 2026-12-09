import React, { useState, type ReactNode } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import { useRouter } from "expo-router";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getSupabase } from "../lib/supabase";
import { useAuth } from "../providers/auth";
import { usePurchases } from "../providers/purchases";
import { useFriendRequests, useFriends, useMyBlocks, useProfile, useUpdateProfile } from "../lib/data";
import { PassportCard, RankBadge, usePassport } from "../ui/Passport";
import { EditorialGlass, EditorialHero, EditorialStatusBar, useEditorialScrollChrome } from "../ui/EditorialChrome";
import { editorialArtwork } from "../ui/EditorialArtwork";
import { Text } from "../ui/Typography";
import { spacing, type, tripColors } from "../ui/theme";
import { REWARD_RULES } from "@marker/skin-golf";
import { REWARD_KIND_LABELS, useMyRewards } from "../lib/rewards";
import { setTeePhotoPromptOptIn, useTeePhotoOptIn } from "../lib/tee-photo-prompt";

export default function ProfileScreen() {
  const router = useRouter();
  const { top, bottom } = useSafeAreaInsets();
  const { onCanvas, onHeroLayout, onScroll } = useEditorialScrollChrome();
  const { signOut } = useAuth();
  const { isPro, logOut } = usePurchases();
  const [deleting, setDeleting] = useState(false);
  const { name, handle, badge } = usePassport();
  const { data: blocks } = useMyBlocks();
  const { data: friends } = useFriends();
  const { data: friendRequests } = useFriendRequests();
  const pendingRequests = friendRequests?.length ?? 0;

  const confirmSignOut = () =>
    Alert.alert("Sign out?", undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: signOut },
    ]);

  const confirmDelete = () =>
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
    );

  return (
    <View style={styles.page}>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingBottom: bottom + spacing.lg }}
        onScroll={onScroll}
        scrollEventThrottle={32}
      >
        <EditorialHero
          neutralScrim
          onLayout={onHeroLayout}
          style={[styles.hero, { paddingTop: top + 64 }]}
          media={<Image accessible={false} source={editorialArtwork.passport} style={styles.coverPhoto}
            contentFit="cover" contentPosition="center" />}
        >
          <View style={styles.identity}>
            <Text accessibilityRole="header" style={styles.title}>{name ?? "Your profile"}</Text>
            {handle && name !== `@${handle}` && <Text style={styles.handle}>@{handle}</Text>}
            {badge && <RankBadge text={badge} />}
          </View>
        </EditorialHero>

        <View style={styles.content}>
          <ProfileSection title="Account">
            <EditProfileRows />
            <ProfileRow icon="sparkles-outline" label="Marker Pro" divider
              detail={isPro ? "Active" : "Trip Planner, unlimited lists and stats by state"}
              onPress={isPro ? undefined : () => router.push("/paywall")} />
          </ProfileSection>

          <TeePhotoNudgeRow />

          <ProfileSection title="Community">
            <ProfileRow icon="people-outline" label={friends?.length ? "Friends" : "Add friends"}
              value={friends?.length ? String(friends.length) : undefined}
              detail={pendingRequests > 0 ? `${pendingRequests} pending ${pendingRequests === 1 ? "request" : "requests"}` : undefined}
              onPress={() => router.push("/friends")} />
            {!!blocks?.length && <ProfileRow icon="ban-outline" label="Blocked accounts" divider
              value={String(blocks.length)} onPress={() => router.push("/blocked")} />}
            <RewardsCard />
          </ProfileSection>

          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Collector card</Text>
            <PassportCard shareStyle={styles.shareButton} inviteStyle={styles.inviteButton} />
          </View>

          <View style={styles.accountActions}>
            <ProfileRow icon="log-out-outline" label="Sign out" onPress={confirmSignOut} />
            <ProfileRow icon="trash-outline" label={deleting ? "Deleting…" : "Delete account"}
              divider destructive disabled={deleting} onPress={confirmDelete} />
          </View>
        </View>
      </ScrollView>

      <EditorialStatusBar onCanvas={onCanvas} />
      <View pointerEvents="box-none" style={[styles.toolbar, { paddingTop: top + 4 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back}
          onPress={() => router.canGoBack() ? router.back() : router.replace("/my-golf")}>
          <EditorialGlass radius={22} light={onCanvas} />
          <Ionicons name="chevron-back" size={23} color={onCanvas ? tripColors.text : "#FFFFFF"} />
        </Pressable>
        <View pointerEvents="none" style={styles.toolbarTitle}>
          <EditorialGlass radius={22} light={onCanvas} />
          <Text style={[styles.toolbarLabel, onCanvas && styles.toolbarLabelOnCanvas]}>Profile</Text>
        </View>
      </View>
    </View>
  );
}

function ProfileSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
      <View style={styles.group}>{children}</View>
    </View>
  );
}

function ProfileRow({ icon, label, detail, value, accessory, divider, disabled, destructive, onPress }: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  detail?: string;
  value?: string;
  accessory?: ReactNode;
  divider?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  onPress?: () => void;
}) {
  const style = [styles.row, divider && styles.rowDivider];
  const content = (
    <>
      <Ionicons name={icon} size={19} color={destructive ? styles.danger.color : tripColors.secondary} />
      <View style={styles.rowCopy}>
        <Text style={[styles.rowLabel, destructive && styles.danger]}>{label}</Text>
        {detail && <Text style={styles.rowDetail}>{detail}</Text>}
      </View>
      {value && <Text style={styles.rowValue}>{value}</Text>}
      {accessory}
      {onPress && <Ionicons name="chevron-forward" size={14} color={tripColors.secondary} />}
    </>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }}
      accessibilityLabel={[label, value, detail].filter(Boolean).join(", ")}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [style, (pressed || disabled) && styles.dimmed]}>
      {content}
    </Pressable>
  ) : <View style={style}>{content}</View>;
}

/** Change display name and handle using the system text prompt. */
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
    <>
      <ProfileRow icon="person-outline" label="Name" value={profile?.display_name ?? "Add"}
        onPress={() =>
          Alert.prompt("Display name", "Shown on your profile.", (v) => save({ display_name: v.trim() || null }), "plain-text", profile?.display_name ?? "")
        } />
      <ProfileRow icon="at-outline" label="Handle" value={profile?.handle ? `@${profile.handle}` : "Add"} divider
        onPress={() =>
          Alert.prompt(
            "Handle",
            "3–24 letters, numbers or underscores. It signs your share card.",
            (v) => {
              const handle = v.trim().toLowerCase().replace(/^@/, "");
              if (!/^[a-z0-9_]{3,24}$/.test(handle)) {
                Alert.alert("Not a valid handle", "Use 3–24 letters, numbers or underscores.");
                return;
              }
              if (handle !== profile?.handle) save({ handle });
            },
            "plain-text",
            profile?.handle ?? "",
          )
        } />
    </>
  );
}

/** Points, level and progress from the community rewards account. */
function RewardsCard() {
  const { data: rewards } = useMyRewards();
  if (!rewards) return null;
  const toNext = rewards.nextLevelAt != null ? Math.max(0, rewards.nextLevelAt - rewards.points) : null;
  const progress = Math.round(rewards.progress * 100);
  return (
    <View style={styles.rewards}>
      <View style={styles.rewardsHeader}>
        <Text style={styles.rowLabel}>Community points</Text>
        <Text style={styles.rowDetail}>Level {rewards.level} · {rewards.levelName}</Text>
      </View>
      <View style={styles.pointTotal}>
        <Text style={styles.points}>{rewards.points.toLocaleString("en-US")}</Text>
        <Text style={styles.rowDetail}>pts</Text>
      </View>
      <View accessibilityRole="progressbar" accessibilityLabel="Progress to the next level"
        accessibilityValue={{ min: 0, max: 100, now: progress }} style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${progress}%` }]} />
      </View>
      <Text style={styles.rowDetail}>
        {toNext != null ? `${toNext} pts to Level ${rewards.level + 1}` : "Top level"}
      </Text>
      {rewards.recent.length > 0 && (
        <View style={styles.recent}>
          {rewards.recent.map((event, index) => (
            <View key={index} style={styles.rewardRow}>
              <Text style={styles.rewardName}>{REWARD_KIND_LABELS[event.kind] ?? event.kind}</Text>
              <Text style={styles.rowDetail}>+{event.points}</Text>
            </View>
          ))}
        </View>
      )}
      <Text style={styles.rules}>{REWARD_RULES.map((rule) => `${rule.label} +${rule.points}`).join(" · ")}</Text>
    </View>
  );
}

function TeePhotoNudgeRow() {
  const optIn = useTeePhotoOptIn();
  if (optIn === "unknown") return null;
  return (
    <ProfileSection title="Preferences">
      <ProfileRow icon="camera-outline" label="Tee photo nudges"
        detail="Get a photo prompt when you’re on a tee with Marker open."
        accessory={
          <Switch
            accessibilityLabel="Tee photo nudges"
            value={optIn === "on"}
            onValueChange={(value) =>
              setTeePhotoPromptOptIn(value).then((state) => {
                if (value && state !== "on")
                  Alert.alert("Location is off", "Turn on location for Marker in Settings to get tee photo nudges.");
              })
            }
            trackColor={{ false: tripColors.divider, true: "#836526" }}
          />
        } />
    </ProfileSection>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tripColors.background },
  hero: { paddingHorizontal: spacing.page, paddingBottom: spacing.lg },
  coverPhoto: { ...StyleSheet.absoluteFill, opacity: 0.82 },
  identity: { alignItems: "flex-start", gap: 5 },
  title: { ...type.editorialTitle, color: "#FFFFFF", fontSize: 33, alignSelf: "stretch" },
  handle: { color: "#E5E7E6", fontSize: 14 },
  toolbar: {
    position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center",
    paddingHorizontal: spacing.page, gap: spacing.sm,
  },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  toolbarTitle: { minHeight: 44, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, justifyContent: "center" },
  toolbarLabel: { color: "#FFFFFF", fontSize: 15, fontWeight: "600" },
  toolbarLabelOnCanvas: { color: tripColors.text },
  content: { paddingHorizontal: spacing.page, paddingTop: spacing.lg, gap: spacing.section },
  section: { gap: spacing.sm },
  sectionTitle: { color: tripColors.text, fontSize: 21, fontWeight: "600", letterSpacing: -0.4 },
  group: { backgroundColor: tripColors.surface, borderRadius: 19, paddingHorizontal: spacing.md },
  row: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingVertical: 11, gap: 12 },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tripColors.divider },
  rowCopy: { flex: 1, gap: 3 },
  rowLabel: { color: tripColors.text, fontSize: 16, fontWeight: "500" },
  rowDetail: { color: tripColors.secondary, fontSize: 13 },
  rowValue: { maxWidth: "58%", flexShrink: 1, textAlign: "right", color: tripColors.secondary, fontSize: 14 },
  dimmed: { opacity: 0.65 },
  accountActions: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tripColors.divider },
  danger: { color: "#A03B2F" },
  shareButton: { borderRadius: 25 },
  inviteButton: { borderRadius: 25, borderWidth: StyleSheet.hairlineWidth, borderColor: tripColors.divider },
  rewards: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tripColors.divider, paddingVertical: spacing.md },
  rewardsHeader: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: 4 },
  pointTotal: { flexDirection: "row", alignItems: "baseline", gap: 5, marginTop: spacing.xs },
  points: { ...type.editorialTitle, fontSize: 30 },
  progressTrack: {
    height: 6, borderRadius: 3, backgroundColor: tripColors.divider,
    marginTop: spacing.sm, marginBottom: spacing.xs, overflow: "hidden",
  },
  progressFill: { height: 6, backgroundColor: tripColors.accent, borderRadius: 3 },
  recent: { marginTop: spacing.sm },
  rewardRow: {
    flexDirection: "row", alignItems: "baseline", gap: spacing.sm,
    paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tripColors.divider,
  },
  rewardName: { flex: 1, color: tripColors.text, fontSize: 13 },
  rules: { color: tripColors.secondary, fontSize: 12, lineHeight: 17, marginTop: spacing.sm },
});
