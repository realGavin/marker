import React, { type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { EditorialGlass } from "./EditorialChrome";
import { Text } from "./Typography";
import { spacing, tripColors, type } from "./theme";

const sheetRadius = 28;

export function ExploreMapSheet({
  title, subtitle, closeLabel, onClose, onBack, backLabel, busy, children,
}: {
  title: string;
  subtitle?: string;
  closeLabel: string;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
  busy?: boolean;
  children: ReactNode;
}) {
  const { height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const close = () => { if (!busy) onClose(); };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onBack ?? close}>
      <View style={styles.modal}>
        <Pressable accessible={false} style={styles.backdrop} onPress={close} />
        <View accessibilityViewIsModal onAccessibilityEscape={close}
          style={[styles.sheet, { maxHeight: height * 0.76, marginBottom: Math.max(bottom, spacing.sm) }]}>
          <EditorialGlass light radius={sheetRadius} />
          <View style={styles.header}>
            {onBack && <Pressable accessibilityRole="button" accessibilityLabel={backLabel}
              onPress={onBack} style={styles.iconButton}>
              <Ionicons name="chevron-back" size={21} color={tripColors.text} />
            </Pressable>}
            <View style={styles.titleGroup}>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} disabled={busy}
              onPress={close} style={styles.iconButton}>
              <Ionicons name="close" size={21} color={tripColors.text} />
            </Pressable>
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(17, 26, 24, 0.24)" },
  sheet: { marginHorizontal: spacing.sm, borderRadius: sheetRadius, padding: spacing.md, gap: spacing.sm },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  titleGroup: { flex: 1, gap: 2 },
  title: { ...type.editorialTitle, fontSize: 26 },
  subtitle: { fontSize: 13, color: tripColors.secondary },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
