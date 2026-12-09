import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useAuth } from "../providers/auth";
import { useFriendRequests } from "../lib/data";
import { colors, spacing } from "./theme";

/**
 * Top-right header button on every tab (V2, decision 0004): Profile and
 * settings live behind it instead of in the tab bar. Guests get "Sign in".
 * A dot shows pending friend requests, which used to badge the Profile tab.
 */
export function AccountButton({ inExplore = false, onDark = false }: { inExplore?: boolean; onDark?: boolean }) {
  const router = useRouter();
  const { session } = useAuth();
  const { data: requests } = useFriendRequests();

  if (inExplore || onDark) {
    return (
      <Pressable
        style={styles.explore}
        onPress={() => router.push(session ? "/profile" : "/sign-in")}
        accessibilityRole="button"
        accessibilityLabel={session ? "Profile and settings" : "Sign in"}
      >
        <Ionicons name="person-outline" size={25} color={onDark ? "#FFFFFF" : colors.primary} />
        {!!session && !!requests?.length && <View style={styles.dot} />}
      </Pressable>
    );
  }

  if (!session) {
    return (
      <Pressable style={styles.signIn} onPress={() => router.push("/sign-in")} hitSlop={8}>
        <Text style={styles.signInText}>Sign in</Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      style={styles.avatar}
      onPress={() => router.push("/profile")}
      hitSlop={8}
      accessibilityLabel="Profile and settings"
    >
      <Ionicons name="person-circle-outline" size={28} color={colors.primary} />
      {requests && requests.length > 0 && <View style={styles.dot} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  avatar: { marginRight: spacing.md },
  explore: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  dot: {
    position: "absolute",
    top: 1,
    right: 0,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.accentFill,
    borderWidth: 1.5,
    borderColor: colors.background,
  },
  signIn: { marginRight: spacing.md },
  signInText: { fontSize: 15, fontWeight: "700", color: colors.primary },
});
