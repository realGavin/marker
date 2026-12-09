import React from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Typography";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { useAuth, useRequireSignIn } from "../../providers/auth";
import { useLists, useMyLogs } from "../../lib/data";
import { PassportCard } from "../../ui/Passport";
import { ShareCard } from "../../ui/ShareCard";
import { editorialArtwork } from "../../ui/EditorialArtwork";
import { tripColors, spacing, type } from "../../ui/theme";
import { EditorialHeader, EditorialHero, EditorialStatusBar, editorCharcoal, useEditorialScrollChrome, useTabContentPadding } from "../../ui/EditorialChrome";

export default function MyGolfScreen() {
  const router = useRouter();
  const bottomPadding = useTabContentPadding();
  const { onCanvas, onHeroLayout, onScroll } = useEditorialScrollChrome();
  const { session } = useAuth();
  const requireSignIn = useRequireSignIn();
  const { data: logs } = useMyLogs();
  const { data: lists } = useLists();
  const rows = [
    { pane: "visited", label: "Played courses", icon: "flag-outline", count: logs?.filter(l => l.status === "visited").length },
    { pane: "want", label: "Want to play", icon: "bookmark-outline", count: logs?.filter(l => l.status === "want").length },
    { pane: "lists", label: "My lists", icon: "layers-outline", count: lists?.filter(l => l.owner_id !== null).length },
    { pane: "stats", label: "Stats", icon: "stats-chart-outline", count: undefined },
  ] as const;
  return (
    <SafeAreaView edges={[]} style={styles.safeArea}>
      <ScrollView style={styles.page} contentContainerStyle={{ paddingBottom: bottomPadding }}
        contentInsetAdjustmentBehavior="never" onScroll={onScroll} scrollEventThrottle={32}>
        <EditorialHero onLayout={onHeroLayout} style={styles.cover} media={
          <Image accessible={false} source={editorialArtwork.passport} style={styles.coverPhoto}
            contentFit="cover" />
        }>
          <EditorialHeader title="My Golf" glassAccount />
          {session ? (
            <PassportCard compact cardFrame={styles.cardFrame} shareStyle={styles.share} glassShare />
          ) : (
            <View style={styles.cardFrame}>
              <Text style={styles.previewCaption}>Sign in to build your card</Text>
              <ShareCard logs={[]} handle={null} compact guestPreview />
            </View>
          )}
        </EditorialHero>
        {session ? (
          <View style={styles.content}>
              <Pressable accessibilityRole="button" style={styles.logButton}
                onPress={() => router.push({ pathname: "/collection/[pane]", params: { pane: "log" } })}>
                <Ionicons name="flag-outline" size={19} color="#FFFFFF" />
                <Text style={styles.buttonLabel}>Log play</Text>
              </Pressable>
              <View style={styles.collection}>
                {rows.map(row => (
                  <Pressable key={row.pane} style={styles.row} accessibilityRole="button"
                    onPress={() => router.push({ pathname: "/collection/[pane]", params: { pane: row.pane } })}>
                    <Ionicons name={row.icon} size={20} color={tripColors.text} />
                    <Text style={styles.rowLabel}>{row.label}</Text>
                    {row.count !== undefined && <Text style={styles.count}>{row.count}</Text>}
                    <Ionicons name="chevron-forward" size={16} color={tripColors.secondary} />
                  </Pressable>
                ))}
              </View>
          </View>
        ) : (
          <View style={styles.guestPrompt}>
            <Text accessibilityRole="header" style={styles.guestTitle}>Start your collection</Text>
            <Text style={styles.guestBody}>Log the courses you’ve played, save where you want to play, and share your card.</Text>
            <Pressable accessibilityRole="button" style={styles.signInButton}
              onPress={() => requireSignIn("Sign in to build your card.")}>
              <Text style={styles.buttonLabel}>Sign in</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
      <EditorialStatusBar onCanvas={onCanvas} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: editorCharcoal },
  page: { flex: 1, backgroundColor: tripColors.background },
  cover: { paddingBottom: 20 },
  coverPhoto: { position: "absolute", bottom: 0, width: "100%", height: "130%", opacity: 0.83 },
  cardFrame: { paddingHorizontal: spacing.page, paddingTop: 12 },
  share: { marginHorizontal: spacing.page, marginTop: 12 },
  content: { paddingHorizontal: spacing.page, paddingTop: 12 },
  guestPrompt: { paddingHorizontal: spacing.page, paddingTop: 28, alignItems: "center" },
  guestTitle: { ...type.editorialTitle, fontSize: 28, textAlign: "center" },
  guestBody: { fontSize: 15, lineHeight: 22, color: tripColors.secondary, textAlign: "center", marginTop: 7, maxWidth: 310 },
  previewCaption: { color: "#F3F5F4", fontSize: 14, marginBottom: 10 },
  signInButton: {
    marginTop: 20, alignSelf: "stretch", alignItems: "center", justifyContent: "center",
    minHeight: 50, padding: spacing.sm, borderRadius: 13, backgroundColor: editorCharcoal,
  },
  logButton: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm,
    minHeight: 50, padding: spacing.sm, backgroundColor: "#836526", borderRadius: 13,
  },
  buttonLabel: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  collection: { marginTop: 8 },
  row: {
    flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 49,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider, paddingVertical: spacing.sm,
  },
  rowLabel: { flex: 1, color: tripColors.text, fontSize: 16 },
  count: { color: tripColors.secondary, fontSize: 14 },
});
