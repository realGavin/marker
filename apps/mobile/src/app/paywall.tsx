import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../ui/Typography";
import Purchases, { type PurchasesPackage } from "react-native-purchases";
import { Stack, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../skin";
import { usePurchases } from "../providers/purchases";
import { colors, spacing, type, radii } from "../ui/theme";

// Only what Pro actually unlocks today (App Store review checks this).
const PERKS: Array<{ icon: string; text: string }> = [
  { icon: "trail-sign-outline", text: "Trip Planner: real itineraries from real courses, built for you" },
  { icon: "list", text: "Unlimited personal lists" },
  { icon: "stats-chart", text: "Your stats: courses played by state" },
];

const ENTITLEMENT = "pro";

export default function PaywallScreen() {
  const router = useRouter();
  const { refresh, isPro } = usePurchases();
  const [packages, setPackages] = useState<PurchasesPackage[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Purchases.getOfferings()
      .then((o) => setPackages(o.current?.availablePackages ?? []))
      .catch(() => setPackages([]));
  }, []);

  const buy = async (pkg: PurchasesPackage) => {
    if (busy) return;
    setBusy(true);
    try {
      await Purchases.purchasePackage(pkg);
      await refresh();
      router.back();
    } catch (e: unknown) {
      const err = e as { userCancelled?: boolean };
      if (!err.userCancelled) Alert.alert("Purchase failed", "Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      const info = await Purchases.restorePurchases();
      await refresh();
      if (info.entitlements.active[ENTITLEMENT]) {
        Alert.alert("Pro restored", "Welcome back.");
        router.back();
      } else {
        Alert.alert("Nothing to restore", "No previous Pro purchase was found for this Apple ID.");
      }
    } catch {
      Alert.alert("Couldn't restore", "Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  // Real saving from the store's own prices, not a hard-coded figure.
  const monthly = packages?.find((p) => p.packageType === "MONTHLY")?.product.price;
  const annual = packages?.find((p) => p.packageType === "ANNUAL")?.product.price;
  const savePct = monthly && annual ? Math.round((1 - annual / (monthly * 12)) * 100) : 0;

  return (
    <>
      <Stack.Screen options={{ presentation: "modal", headerShown: false }} />
      <ScrollView style={styles.container} contentContainerStyle={{ padding: spacing.lg }}>
        <Pressable style={styles.close} onPress={() => router.back()} hitSlop={12}>
          <Ionicons name="close" size={24} color={colors.textSecondary} />
        </Pressable>

        <Text style={[type.title, { marginTop: spacing.xl }]}>
          {skin.vocab.appName} Pro
        </Text>
        <Text style={[type.caption, { marginTop: spacing.xs, marginBottom: spacing.lg }]}>
          The complete collector's toolkit.
        </Text>

        {PERKS.map((p) => (
          <View key={p.text} style={styles.perkRow}>
            <Ionicons name={p.icon as never} size={20} color={colors.primary} />
            <Text style={type.body}>{p.text}</Text>
          </View>
        ))}

        {isPro && (
          <View style={styles.proNote}>
            <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
            <Text style={[type.body, { flex: 1 }]}>
              You're Pro. If the Trip Planner still asks you to upgrade, give it a minute to sync and try again.
            </Text>
          </View>
        )}

        <View style={{ marginTop: spacing.xl, gap: spacing.sm }}>
          {isPro ? null : packages === null ? (
            <ActivityIndicator color={colors.primary} />
          ) : packages.length === 0 ? (
            <Text style={[type.caption, { textAlign: "center" }]}>
              Plans aren't available right now. Try again later.
            </Text>
          ) : (
            packages.map((pkg) => (
              <Pressable
                key={pkg.identifier}
                style={[styles.planButton, pkg.packageType === "ANNUAL" && styles.planPrimary, busy && { opacity: 0.6 }]}
                onPress={() => buy(pkg)}
                disabled={busy}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={[styles.planTitle, pkg.packageType === "ANNUAL" && { color: "#FFF" }]}>
                    {pkg.packageType === "ANNUAL" ? "Annual" : pkg.packageType === "MONTHLY" ? "Monthly" : pkg.product.title}
                  </Text>
                  {pkg.packageType === "ANNUAL" && savePct > 0 && (
                    <View style={styles.saveBadge}>
                      <Text style={styles.saveBadgeText}>SAVE {savePct}%</Text>
                    </View>
                  )}
                </View>
                <Text style={[styles.planPrice, pkg.packageType === "ANNUAL" && { color: "#FFF" }]}>
                  {pkg.product.priceString}
                  {pkg.packageType === "ANNUAL" ? " / year" : pkg.packageType === "MONTHLY" ? " / month" : ""}
                </Text>
              </Pressable>
            ))
          )}
        </View>

        <Pressable onPress={restore} disabled={busy} style={{ marginTop: spacing.lg }}>
          <Text style={[type.caption, { textAlign: "center" }]}>Restore purchase</Text>
        </Pressable>

        <Text style={[type.caption, styles.legalNote]}>
          Subscriptions renew automatically until cancelled in your App Store settings.
        </Text>
        <View style={styles.legalRow}>
          <Pressable onPress={() => Linking.openURL("https://marker-tiles.shuozeng21.workers.dev/privacy")}>
            <Text style={styles.legalLink}>Privacy Policy</Text>
          </Pressable>
          <Text style={type.caption}>·</Text>
          <Pressable onPress={() => Linking.openURL("https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")}>
            <Text style={styles.legalLink}>Terms of Use</Text>
          </Pressable>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  proNote: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
  },
  container: { flex: 1, backgroundColor: colors.background },
  close: { position: "absolute", top: spacing.md, right: spacing.md, zIndex: 1 },
  perkRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm },
  planButton: {
    borderRadius: radii.card,
    borderWidth: 1.5,
    borderColor: colors.primary,
    padding: spacing.md,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: colors.surface,
  },
  planPrimary: { backgroundColor: colors.primary },
  planTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  saveBadge: { backgroundColor: colors.accentFill, borderRadius: 2, paddingHorizontal: 6, paddingVertical: 2 },
  saveBadgeText: { fontSize: 10, fontWeight: "800", color: "#1A1A18", letterSpacing: 0.5 },
  planPrice: { fontSize: 15, fontWeight: "600", color: colors.textPrimary },
  legalNote: { textAlign: "center", marginTop: spacing.lg },
  legalRow: {
    flexDirection: "row",
    gap: spacing.xs,
    alignItems: "center",
    justifyContent: "center",
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  legalLink: { fontSize: 12, color: colors.primary, textDecorationLine: "underline" },
});
