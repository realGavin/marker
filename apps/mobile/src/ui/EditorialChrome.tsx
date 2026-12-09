import React, { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, Text as SystemText, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from "react-native";
import { Text } from "./Typography";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { StatusBar } from "expo-status-bar";
import { useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AccountButton } from "./AccountButton";
import { spacing, tripColors } from "./theme";

export const editorCharcoal = "#26322F";
export const TAB_DOCK_HEIGHT = 62;

export function useTabDockBottom() {
  return Math.max(10, useSafeAreaInsets().bottom - 5);
}

export function useTabDockStyle() {
  const bottom = useTabDockBottom();
  return useMemo(() => [styles.dock, { bottom }], [bottom]);
}

export function useTabContentPadding() {
  return useTabDockBottom() + TAB_DOCK_HEIGHT + spacing.lg;
}

const GlassAvailable = createContext(false);

export function EditorialGlassProvider({ children }: { children: ReactNode }) {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceTransparencyEnabled().then((enabled) => {
      if (mounted) setReduced(enabled);
    }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener("reduceTransparencyChanged", setReduced);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return <GlassAvailable.Provider value={!reduced && isLiquidGlassAvailable()}>{children}</GlassAvailable.Provider>;
}

export function EditorialGlass({ radius, light = false }: { radius: number; light?: boolean }) {
  const available = useContext(GlassAvailable);
  if (!available) {
    return (
      <View pointerEvents="none" style={[
        StyleSheet.absoluteFill,
        { borderRadius: radius, backgroundColor: light ? tripColors.surface : editorCharcoal },
        light ? styles.lightOutline : styles.darkOutline,
      ]} />
    );
  }

  return <GlassView
    pointerEvents="none"
    style={[StyleSheet.absoluteFill, { borderRadius: radius }]}
    glassEffectStyle={light ? "regular" : "clear"}
    tintColor={light ? "rgba(255, 255, 255, 0.22)" : "rgba(25, 37, 34, 0.35)"}
    colorScheme={light ? "light" : "dark"}
  />;
}

export function useEditorialScrollChrome() {
  const { top } = useSafeAreaInsets();
  const offset = useRef(0);
  const heroBottom = useRef(0);
  const [onCanvas, setOnCanvas] = useState(false);
  const [floatingActions, setFloatingActions] = useState(false);
  const update = () => {
    if (!heroBottom.current) return;
    setOnCanvas(offset.current + top / 2 >= heroBottom.current);
    setFloatingActions(offset.current + top >= heroBottom.current);
  };
  return {
    onCanvas,
    floatingActions,
    onHeroLayout: (event: LayoutChangeEvent) => {
      heroBottom.current = event.nativeEvent.layout.height;
      update();
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = event.nativeEvent.contentOffset.y;
      update();
    },
  };
}

export function EditorialStatusBar({ onCanvas = false }: { onCanvas?: boolean }) {
  const focused = useIsFocused();
  return focused ? <StatusBar style={onCanvas ? "dark" : "light"} /> : null;
}

export function EditorialHeader({ title, actions, wordmark = false, glassAccount = false }: {
  title: string;
  actions?: ReactNode;
  wordmark?: boolean;
  glassAccount?: boolean;
}) {
  const { top } = useSafeAreaInsets();
  return (
    <View style={[styles.header, { minHeight: 55 + top, paddingTop: top + 4 }]}>
      {wordmark ? (
        <SystemText accessibilityRole="header" accessibilityLabel="Marker" style={[styles.title, styles.wordmark]}>
          {title}
        </SystemText>
      ) : <Text accessibilityRole="header" style={styles.title}>{title}</Text>}
      <View style={styles.actions}>
        {glassAccount ? (
          <View>
            <EditorialGlass radius={22} />
            <AccountButton onDark />
          </View>
        ) : <AccountButton onDark />}
        {actions}
      </View>
    </View>
  );
}

export function EditorialHero({ media, children, style, onLayout, neutralScrim = false }: {
  media?: ReactNode;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
  neutralScrim?: boolean;
}) {
  return (
    <View style={[styles.hero, style]} onLayout={onLayout}>
      {media && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {media}
          <View style={[StyleSheet.absoluteFill, neutralScrim ? styles.neutralScrim : styles.scrim]} />
        </View>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: "absolute", start: 15, end: 15, height: TAB_DOCK_HEIGHT,
    paddingVertical: 4, borderRadius: 25, borderTopWidth: 0,
    shadowColor: "#25312F", shadowOpacity: 0.09, shadowRadius: 15, shadowOffset: { width: 0, height: 5 },
    elevation: 0,
  },
  header: {
    minHeight: 55, paddingHorizontal: spacing.page, paddingVertical: 4,
    flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm,
  },
  actions: { flexDirection: "row", alignItems: "center", gap: 4 },
  title: { flexShrink: 1, fontSize: 34, fontWeight: "500", color: "#FFFFFF", letterSpacing: -0.9 },
  wordmark: { fontSize: 37, fontWeight: "800", letterSpacing: -1.8 },
  hero: { backgroundColor: editorCharcoal, overflow: "hidden" },
  scrim: {
    experimental_backgroundImage: "linear-gradient(180deg, rgba(16, 27, 25, 0.64) 0%, rgba(16, 27, 25, 0.30) 26%, rgba(16, 27, 25, 0.07) 57%, rgba(16, 27, 25, 0.67) 100%)",
  },
  neutralScrim: {
    experimental_backgroundImage: "linear-gradient(180deg, rgba(0, 0, 0, 0.50) 0%, rgba(0, 0, 0, 0.14) 28%, transparent 60%, rgba(0, 0, 0, 0.68) 100%)",
  },
  lightOutline: { borderWidth: StyleSheet.hairlineWidth, borderColor: tripColors.divider },
  darkOutline: { borderWidth: StyleSheet.hairlineWidth, borderColor: "#7D8985" },
});
