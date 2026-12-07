import React from "react";
import { StyleSheet, View } from "react-native";
import { Tabs } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { tripColors } from "../../ui/theme";
import { EditorialGlass, useTabDockStyle } from "../../ui/EditorialChrome";
import { useManropeFace } from "../../ui/Typography";
import { TeePhotoBanner } from "../../ui/TeePhotoBanner";

/** Explore, Trips, and My Golf share the same floating navigation. */
export default function TabsLayout() {
  const dock = useTabDockStyle();
  const labelFace = useManropeFace("600");

  return (
    <View style={styles.page}>
      <Tabs
        safeAreaInsets={{ bottom: 0 }}
        screenOptions={{
          headerShown: false,
          tabBarHideOnKeyboard: true,
          tabBarActiveTintColor: "#76591F",
          tabBarInactiveTintColor: tripColors.secondary,
          tabBarLabelStyle: [styles.label, labelFace && { fontFamily: labelFace, fontWeight: undefined }],
          tabBarLabelPosition: "below-icon",
          tabBarStyle: dock,
          tabBarBackground: () => <EditorialGlass light radius={25} />,
        }}
      >
        <Tabs.Screen name="index" options={{
          title: "Explore",
          tabBarIcon: ({ color, size }) => <Ionicons name="compass-outline" color={color} size={size} />,
        }} />
        <Tabs.Screen name="trips" options={{
          title: "Trips",
          tabBarIcon: ({ color, size }) => <Ionicons name="trail-sign-outline" color={color} size={size} />,
        }} />
        <Tabs.Screen name="my-golf" options={{
          title: "My Golf",
          tabBarIcon: ({ color, size }) => <Ionicons name="golf-outline" color={color} size={size} />,
        }} />
      </Tabs>
      <TeePhotoBanner />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tripColors.background },
  label: { fontSize: 11, fontWeight: "600" },
});
