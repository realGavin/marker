import React, { type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { EditorialGlass } from "./EditorialChrome";
import { Text } from "./Typography";
import { spacing, tripColors } from "./theme";

export function CourseDisclosure({ title, icon, subtitle, value, expanded, onToggle, children }: {
  title: string;
  icon: ReactNode;
  subtitle?: string;
  value?: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, value, subtitle].filter(Boolean).join(", ")}
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <EditorialGlass light radius={16} />
        <View style={styles.icon}>{icon}</View>
        <View style={styles.text}>
          <View style={styles.headline}>
            <Text style={styles.title}>{title}</Text>
            {!!value && <Text style={styles.value}>{value}</Text>}
          </View>
          {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
        </View>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={tripColors.text} />
      </Pressable>
      {expanded && <View style={styles.content}>{children}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 12 },
  header: {
    flexDirection: "row", alignItems: "center", gap: 10, minHeight: 59,
    paddingHorizontal: 13, paddingVertical: 8, borderRadius: 16,
  },
  pressed: { opacity: 0.72 },
  icon: { width: 32, alignItems: "center" },
  text: { flex: 1, gap: 2 },
  headline: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", columnGap: spacing.sm },
  title: { fontSize: 17, fontWeight: "600", color: tripColors.text },
  value: { fontSize: 14, fontWeight: "500", color: tripColors.secondary, flexShrink: 1 },
  subtitle: { fontSize: 12, lineHeight: 17, color: tripColors.secondary },
  content: { paddingHorizontal: 12, paddingVertical: 9 },
});
