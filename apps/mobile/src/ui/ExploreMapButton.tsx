import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { Text } from "./Typography";
import Ionicons from "@expo/vector-icons/Ionicons";
import { EditorialGlass } from "./EditorialChrome";
import { tripColors } from "./theme";

export function ExploreMapButton({ onPress, glass = false }: { onPress: () => void; glass?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Map"
      onPress={onPress}
      style={({ pressed }) => [styles.control, glass && styles.transparent, pressed && (glass ? styles.glassPressed : styles.pressed)]}
    >
      {glass && <EditorialGlass radius={15} />}
      <Ionicons name="map-outline" size={glass ? 22 : 23} color={glass ? "#FFFFFF" : tripColors.text} />
      <Text style={[styles.label, glass && styles.onGlass]}>Map</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  control: {
    minWidth: 108,
    minHeight: 46,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#E4E6E8",
  },
  label: { color: tripColors.text, fontSize: 16, fontWeight: "700" },
  transparent: { backgroundColor: "transparent", borderRadius: 15 },
  onGlass: { color: "#FFFFFF", fontWeight: "400" },
  glassPressed: { transform: [{ scale: 0.97 }] },
  pressed: { backgroundColor: "#DADDE0" },
});
