import React, { useState } from "react";
import { Linking, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { SafeAreaView } from "react-native-safe-area-context";
import { spacing, tripColors } from "./theme";

export interface PhotoCredit {
  title: string;
  author: string;
  page: string;
  license: string;
  licenseUrl?: string;
}

export function PhotoCredits({ credits, imageNotes = [], onDark = false }: {
  credits: readonly PhotoCredit[];
  imageNotes?: readonly string[];
  onDark?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  if (credits.length === 0 && imageNotes.length === 0) return null;

  return (
    <>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={[styles.trigger, onDark && { alignSelf: "center" }]}>
        <Text style={[styles.triggerText, onDark && { color: "#D7DEDB" }]}>Photo credits</Text>
      </Pressable>
      {open && (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
          <SafeAreaView edges={["bottom"]} accessibilityViewIsModal onAccessibilityEscape={close} style={styles.page}>
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.heading}>Photo credits</Text>
              <Pressable accessibilityRole="button" onPress={close} style={styles.target}>
                <Text style={styles.action}>Done</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.content}>
              {credits.map((credit) => (
                <View key={credit.page}>
                  <Text style={styles.title}>{credit.title}</Text>
                  <View style={styles.links}>
                    <CreditLink label={credit.author} url={credit.page} />
                    {credit.licenseUrl
                      ? <CreditLink label={credit.license} url={credit.licenseUrl} />
                      : <Text style={styles.note}>{credit.license}</Text>}
                  </View>
                </View>
              ))}
              {imageNotes.map((note) => <Text key={note} style={styles.note}>{note}</Text>)}
              {credits.length > 0 && <Text style={styles.note}>Photos resized or cropped for display.</Text>}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </>
  );
}

function CreditLink({ label, url }: { label: string; url: string }) {
  return <Pressable accessibilityRole="link" style={styles.target}
    onPress={() => void Linking.openURL(url).catch(() => {})}>
    <Text style={styles.link}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  trigger: { minHeight: 44, alignSelf: "flex-start", justifyContent: "center" },
  triggerText: { color: tripColors.secondary, fontSize: 13, textDecorationLine: "underline" },
  page: { flex: 1, backgroundColor: tripColors.background },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    gap: spacing.sm, paddingHorizontal: spacing.page, paddingTop: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider,
  },
  heading: { flexShrink: 1, color: tripColors.text, fontSize: 20, fontWeight: "600" },
  content: { padding: spacing.page, gap: spacing.xs },
  title: { color: tripColors.text, fontSize: 14, fontWeight: "600" },
  links: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: spacing.md },
  target: { minHeight: 44, minWidth: 44, justifyContent: "center" },
  action: { color: tripColors.text, fontSize: 15, fontWeight: "600", textAlign: "right" },
  link: { color: tripColors.text, fontSize: 13, textDecorationLine: "underline" },
  note: { color: tripColors.secondary, fontSize: 12 },
});
