import React from "react";
import { View } from "react-native";
import { Tabs } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../../ui/theme";
import { TeePhotoBanner } from "../../ui/TeePhotoBanner";
import { AccountButton } from "../../ui/AccountButton";

/**
 * Three tabs, one per golfer intent (V2, decision 0004):
 *   Explore — discover and research courses (Discover + Map modes)
 *   Trips   — plan and travel
 *   My Golf — collect and remember (played, want to play, lists, stats)
 * Profile and settings sit behind the account button in every tab's header.
 */
export default function TabsLayout() {
  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={{
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: "#ABABA7",
          headerStyle: { backgroundColor: colors.background },
          // Large, left-aligned screen titles (design tokens, decision 0005).
          headerTitleAlign: "left",
          headerTitleStyle: { color: colors.textPrimary, fontSize: 28, fontWeight: "700", letterSpacing: -0.3 },
          headerShadowVisible: false,
          headerRight: () => <AccountButton />,
          tabBarStyle: {
            backgroundColor: colors.background,
            borderTopWidth: 1,
            borderTopColor: colors.hairline,
          },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: "Explore",
            tabBarIcon: ({ color, size }) => <Ionicons name="compass-outline" color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="trips"
          options={{
            title: "Trips",
            tabBarIcon: ({ color, size }) => <Ionicons name="trail-sign-outline" color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="my-golf"
          options={{
            title: "My Golf",
            tabBarIcon: ({ color, size }) => <Ionicons name="golf-outline" color={color} size={size} />,
          }}
        />
      </Tabs>
      {/* Opt-in, foreground-only "on a tee? add a photo" prompt (lib/tee-photo-prompt.ts). */}
      <TeePhotoBanner />
    </View>
  );
}
