import React from "react";
import { LogBox } from "react-native";
import { Stack, router } from "expo-router";
import { StatusBar } from "expo-status-bar";

// Unsigned simulator builds can't touch the keychain, which trips a harmless
// push-registration read inside expo-notifications (we only use local
// notifications). Signed builds don't hit this at all.
LogBox.ignoreLogs([/ExpoPushTokenManager/, /persisted server registration/]);
import { AuthProvider, takeReturnTo, useAuth } from "../providers/auth";
import { PurchasesProvider } from "../providers/purchases";
import { useProfile } from "../lib/data";
import { QueryProvider } from "../providers/query";
import { isBackendConfigured } from "../lib/env";
import { BUTTON_H, colors, radii, spacing, type } from "../ui/theme";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { cancelLegacyReminders } from "../lib/reminders";

// Deep links (marker://place/…) open with the tabs underneath, so the course
// page always has a back button.
export const unstable_settings = { initialRouteName: "(tabs)" };

function Gate() {
  const { session, loading, signOut } = useAuth();
  const signedIn = isBackendConfigured && !!session;
  const { data: profile, isPending: profilePending, isError: profileError, refetch, isRefetching } = useProfile();

  // Unconditional: needs no server data, only the on-device notification
  // queue, so it must not be gated on auth or a successful fetch — see
  // cancelLegacyReminders' own doc comment for why that matters. Lives here
  // (mounted once at app start) rather than in the Trips tab, because Expo
  // Router tabs are lazy: a tester who never opens Trips would otherwise
  // keep the legacy 24h/4h alarms (including the 3am one) queued forever.
  React.useEffect(() => {
    cancelLegacyReminders().catch(() => {});
  }, []);

  const needsOnboarding = signedIn && profile != null && profile.handle == null;

  // A new account finishing onboarding goes back to where it signed in from.
  // (Hooks must stay above the boot-spinner early return below: React needs
  // the same hooks in the same order on every render.)
  const wasOnboarding = React.useRef(needsOnboarding);
  React.useEffect(() => {
    if (wasOnboarding.current && !needsOnboarding && signedIn) {
      const to = takeReturnTo();
      if (to && to !== "/") setTimeout(() => router.push(to as never), 0);
    }
    wasOnboarding.current = needsOnboarding;
  }, [needsOnboarding, signedIn]);

  // Spinner only while the app boots: once the navigator has mounted it must
  // never unmount, or signing in from (say) a course page would throw away the
  // golfer's place in the app. A signed-in launch waits for the profile so a
  // new account goes straight to onboarding instead of flashing the tabs.
  const booted = React.useRef(false);
  if (!booted.current && (loading || (signedIn && profilePending))) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  booted.current = true;

  // Signed in but the profile never loaded: we can't tell whether onboarding is
  // needed, so don't guess (guessing "no" let new accounts skip their handle).
  if (signedIn && profile === undefined && profileError) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.lg, backgroundColor: colors.background }}>
        <Text style={[type.heading, { textAlign: "center" }]}>Couldn't load your account</Text>
        <Text style={[type.caption, { textAlign: "center", marginTop: spacing.xs }]}>Check your connection and try again.</Text>
        <Pressable
          onPress={() => refetch()}
          disabled={isRefetching}
          style={{ marginTop: spacing.lg, height: BUTTON_H, alignSelf: "stretch", borderRadius: radii.control, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", opacity: isRefetching ? 0.6 : 1 }}
        >
          <Text style={{ color: "#FFF", fontSize: 16, fontWeight: "700" }}>{isRefetching ? "Trying…" : "Try again"}</Text>
        </Pressable>
        <Pressable onPress={() => signOut()} style={{ marginTop: spacing.md }} hitSlop={8}>
          <Text style={{ color: colors.primary, fontSize: 15, fontWeight: "600" }}>Sign out</Text>
        </Pressable>
      </View>
    );
  }
  const header = { headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.primary };

  // V2 (decision 0004): guests browse everything public — Explore, course
  // pages, holes, compare, rankings, trip ideas. Screens that are only about
  // the golfer's own account need a session; actions that write data call
  // useRequireSignIn() and open the sign-in sheet.
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={signedIn && needsOnboarding}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>
      <Stack.Protected guard={!needsOnboarding}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="place/[slug]" options={{ ...header, title: "" }} />
        <Stack.Screen name="list/[id]" options={{ ...header, title: "" }} />
        {/* V2 golf screens (architecture §5.2) */}
        <Stack.Screen name="course/[slug]/holes" options={{ ...header, title: "" }} />
        <Stack.Screen name="compare" options={{ ...header, title: "Compare" }} />
        <Stack.Screen name="where-to-play" options={{ ...header, title: "" }} />
        <Stack.Screen name="paywall" options={{ presentation: "modal" }} />
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="profile" options={{ ...header, title: "Profile" }} />
          <Stack.Screen name="friends" options={{ ...header, title: "" }} />
          <Stack.Screen name="friend/[id]" options={{ ...header, title: "" }} />
          <Stack.Screen name="blocked" options={{ ...header, title: "" }} />
          <Stack.Screen name="tee-photo" options={{ ...header, title: "Tee photo" }} />
        </Stack.Protected>
      </Stack.Protected>
      {/* Not guarded: it closes itself once a session exists (see sign-in.tsx). */}
      <Stack.Screen name="sign-in" options={{ presentation: "modal" }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <PurchasesProvider>
        <QueryProvider>
          <StatusBar style="dark" />
          <Gate />
        </QueryProvider>
      </PurchasesProvider>
    </AuthProvider>
  );
}
