import React from "react";
import { LogBox } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

// Unsigned simulator builds can't touch the keychain, which trips a harmless
// push-registration read inside expo-notifications (we only use local
// notifications). Signed builds don't hit this at all.
LogBox.ignoreLogs([/ExpoPushTokenManager/, /persisted server registration/]);
import { AuthProvider, useAuth } from "../providers/auth";
import { PurchasesProvider } from "../providers/purchases";
import { useProfile } from "../lib/data";
import { QueryProvider } from "../providers/query";
import { isBackendConfigured } from "../lib/env";
import { colors } from "../ui/theme";
import { ActivityIndicator, View } from "react-native";
import { cancelLegacyReminders } from "../lib/reminders";

function Gate() {
  const { session, loading } = useAuth();
  const signedIn = isBackendConfigured && !!session;
  const { data: profile, isPending: profilePending } = useProfile();

  // Unconditional: needs no server data, only the on-device notification
  // queue, so it must not be gated on auth or a successful fetch — see
  // cancelLegacyReminders' own doc comment for why that matters. Lives here
  // (mounted once at app start) rather than in the Trips tab, because Expo
  // Router tabs are lazy: a tester who never opens Trips would otherwise
  // keep the legacy 24h/4h alarms (including the 3am one) queued forever.
  React.useEffect(() => {
    cancelLegacyReminders().catch(() => {});
  }, []);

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

  const needsOnboarding = signedIn && profile != null && profile.handle == null;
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
