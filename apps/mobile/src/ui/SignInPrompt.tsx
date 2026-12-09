import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, spacing, type, radii } from "./theme";

/** Card shown to guests where a screen is about their own golf (My Golf, Your trips). */
export function SignInPrompt({ icon, title, body }: { icon: string; title: string; body: string }) {
  const router = useRouter();
  return (
    <View style={styles.card}>
      <Ionicons name={icon as never} size={30} color={colors.primary} />
      <Text style={[type.heading, { marginTop: spacing.sm, textAlign: "center" }]}>{title}</Text>
      <Text style={[type.caption, { marginTop: spacing.xs, textAlign: "center" }]}>{body}</Text>
      <Pressable style={styles.button} onPress={() => router.push({ pathname: "/sign-in", params: { why: body } })}>
        <Text style={styles.buttonText}>Sign in or create an account</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.hairline,
    padding: spacing.lg,
    margin: spacing.md,
  },
  button: {
    marginTop: spacing.md,
    height: 44,
    alignSelf: "stretch",
    borderRadius: radii.card,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  buttonText: { color: "#FFF", fontSize: 15, fontWeight: "700" },
});
