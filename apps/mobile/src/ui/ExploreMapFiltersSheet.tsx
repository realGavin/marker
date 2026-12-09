import React, { useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ExploreMapSheet } from "./ExploreMapSheet";
import { Text } from "./Typography";
import { spacing, tripColors } from "./theme";

export type MapFilters = {
  tags: ReadonlySet<string>;
  radiusMi: number | null;
  driveMin: number | null;
};

export type MapFilterGroup = { key: string; label: string; options: { key: string; label: string }[] };
const radiusChoices = [25, 50, 100];
const driveChoices = [30, 60, 90];
export const emptyMapFilters: MapFilters = { tags: new Set(), radiusMi: null, driveMin: null };

export function mapFilterCount({ tags, radiusMi, driveMin }: MapFilters) {
  return tags.size + Number(radiusMi !== null) + Number(driveMin !== null);
}

export function ExploreMapFiltersSheet({
  applied, groups, listTitle, onApply, onClose,
}: {
  applied: MapFilters;
  groups: MapFilterGroup[];
  listTitle?: string;
  onApply: (filters: MapFilters) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(applied);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  const toggleTag = (key: string) => {
    setDraft((value) => {
      const tags = new Set(value.tags);
      if (tags.has(key)) tags.delete(key);
      else tags.add(key);
      return { ...value, tags };
    });
  };

  const apply = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await onApply(draft);
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };
  const count = mapFilterCount(draft);

  return (
    <ExploreMapSheet title="Filters" subtitle={listTitle ? `Courses in ${listTitle}` : undefined}
      closeLabel="Close filters" onClose={onClose} busy={busy}>
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator>
        {groups.map(({ key, label, options }) => (
          <FilterGroup key={key} title={label}>
            {options.map((option) => (
              <FilterChip key={option.key} label={option.label} selected={draft.tags.has(option.key)}
                disabled={busy} onPress={() => toggleTag(option.key)} />
            ))}
          </FilterGroup>
        ))}
        <FilterGroup title="Distance from me">
          {radiusChoices.map((miles) => (
            <FilterChip key={miles} label={`Within ${miles} mi`} selected={draft.radiusMi === miles}
              disabled={busy} onPress={() => setDraft((value) => ({
                ...value, radiusMi: value.radiusMi === miles ? null : miles,
              }))} />
          ))}
        </FilterGroup>
        <FilterGroup title="Estimated drive time" detail="Uses straight-line distance to estimate drive time.">
          {driveChoices.map((minutes) => (
            <FilterChip key={minutes} label={`${minutes} min`} selected={draft.driveMin === minutes}
              disabled={busy} onPress={() => setDraft((value) => ({
                ...value, driveMin: value.driveMin === minutes ? null : minutes,
              }))} />
          ))}
        </FilterGroup>
      </ScrollView>
      <View style={styles.footer}>
        <Pressable accessibilityRole="button" accessibilityLabel="Clear filters" disabled={!count || busy}
          onPress={() => setDraft(emptyMapFilters)} style={[styles.reset, (!count || busy) && styles.disabled]}>
          <Text style={styles.resetText}>Clear</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Apply filters" disabled={busy}
          accessibilityState={{ busy }} onPress={apply} style={styles.apply}>
          <Text style={styles.applyText}>{busy ? "Applying…" : count ? `Apply filters (${count})` : "Apply filters"}</Text>
        </Pressable>
      </View>
    </ExploreMapSheet>
  );
}

function FilterGroup({ title, detail, children }: { title: string; detail?: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.groupTitle}>{title}</Text>
      {!!detail && <Text style={styles.detail}>{detail}</Text>}
      <View style={styles.chipRow}>{children}</View>
    </View>
  );
}

function FilterChip({ label, selected, disabled, onPress }: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, disabled }}
      disabled={disabled} onPress={onPress} style={[styles.chip, selected && styles.chipSelected]}>
      {selected && <Ionicons name="checkmark" size={15} color="#76591F" />}
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 0, flexShrink: 1, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tripColors.divider },
  bodyContent: { paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.sm },
  group: { paddingHorizontal: spacing.xs, paddingVertical: 5, gap: 4 },
  groupTitle: { color: tripColors.text, fontSize: 15, fontWeight: "600" },
  detail: { color: tripColors.secondary, fontSize: 13 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  chip: {
    flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44,
    borderRadius: 22, paddingHorizontal: 12, paddingVertical: 6, maxWidth: "100%",
    borderWidth: StyleSheet.hairlineWidth, borderColor: "#747C7C", backgroundColor: "#FFFFFF76",
  },
  chipSelected: { backgroundColor: "#E8D8AD", borderColor: "#836526" },
  chipText: { color: tripColors.text, fontSize: 14, flexShrink: 1 },
  chipTextSelected: { color: "#76591F", fontWeight: "600" },
  footer: {
    flexDirection: "row", gap: spacing.sm, alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tripColors.divider, paddingTop: spacing.sm,
  },
  reset: { minWidth: 62, minHeight: 46, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  resetText: { color: tripColors.text, fontSize: 14, fontWeight: "600" },
  disabled: { opacity: 0.42 },
  apply: { flex: 1, minHeight: 46, borderRadius: 23, backgroundColor: tripColors.text,
    alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  applyText: { color: "#FFFFFF", fontSize: 15, fontWeight: "600", textAlign: "center" },
});
