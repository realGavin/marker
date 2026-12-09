import React, { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { courseCoastalLabel, courseExperienceProfile, courseExperienceReview, courseLayoutNames, experienceTitle } from "../lib/course-experiences";
import { courseHistoryFor } from "../lib/course-history";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { CourseDisclosure } from "./CourseDisclosure";
import { Text } from "./Typography";
import { spacing, tripColors } from "./theme";

type CourseFact = { label: string; value: string; derived?: boolean };

const settings = [
  { tag: "near-coast", label: "Near the coast", icon: "tsunami", color: "#2C6570" },
  { tag: "lakeside", label: "Lakeside", icon: "water", color: "#3C5F85" },
  { tag: "arid", label: "Desert climate", icon: "cactus", color: "#934C32" },
  { tag: "wooded", label: "Wooded", icon: "pine-tree", color: "#335D46" },
  { tag: "hilly", label: "Hilly", icon: "terrain", color: "#5C6439" },
] as const;

export function CourseDetails({ slug, facts, settingsFromCourse, tags, description, children }: {
  slug: string;
  facts: readonly CourseFact[];
  settingsFromCourse: readonly string[];
  tags: readonly string[];
  description?: string;
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(true);
  const shownSettings = settings.filter((setting) =>
    settingsFromCourse.includes(setting.label) || tags.includes(setting.tag));
  const settingLabels = [...new Set([...settingsFromCourse, ...shownSettings.map((setting) => setting.label)])];
  const displayFacts: CourseFact[] = [];
  const history = courseHistoryFor(slug);
  const linksStyle = courseExperienceReview(slug)?.linksStyle;
  const { primary, secondary } = courseExperienceProfile(slug);
  const layouts = courseLayoutNames(slug);
  const coastal = courseCoastalLabel(slug);
  const access = history?.access?.value ?? facts.find((fact) => fact.label === "Access")?.value;
  const designer = history?.designer ?? facts.find((fact) => fact.label === "Designer");
  const elevation = facts.find((fact) => fact.label === "Elevation");
  const season = facts.find((fact) => fact.label === "Season");
  displayFacts.push({ label: "Primary type", value: primary ? experienceTitle(primary) : "Unclassified" });
  if (secondary.length) displayFacts.push({ label: "Also fits", value: secondary.map(experienceTitle).join(" · ") });
  if (coastal) displayFacts.push({ label: "Coastal experience", value: coastal });
  if (layouts.length) displayFacts.push({ label: "Layouts", value: layouts.join(" · ") });
  if (linksStyle === "Links-style") displayFacts.push({ label: "Style", value: linksStyle });
  if (settingLabels.length > 0) displayFacts.push({ label: "Setting", value: settingLabels.join(" · ") });
  if (elevation) displayFacts.push({ ...elevation, label: "Terrain" });
  if (season) displayFacts.push(season);
  displayFacts.push(...facts.filter(({ label }) =>
    !["Access", "Designer", "Elevation", "Season"].includes(label) && !(linksStyle && label === "Style")));

  const mainSetting = shownSettings[0];
  const subtitle = [mainSetting?.label ?? settingLabels[0], access ? `${access} access` : null]
    .filter(Boolean).join(" · ");
  return (
    <CourseDisclosure
      title="Course details"
      icon={<MaterialCommunityIcons name={mainSetting?.icon ?? "flag-outline"} size={28}
        color={mainSetting?.color ?? tripColors.secondary} accessible={false} />}
      subtitle={subtitle}
      expanded={expanded}
      onToggle={() => setExpanded((value) => !value)}
    >
      {!!description && <Text style={styles.prose}>{description}</Text>}
      <FactRow label="Access">
        {history?.access ? <FactValue fact={history.access} /> : (
          <Text style={styles.value}>{access ?? "Not listed"}</Text>
        )}
      </FactRow>
      {!!designer && (
        <FactRow label="Designer">
          <FactValue fact={designer} />
        </FactRow>
      )}
      {!!history?.tournaments?.length && (
        <FactRow label="Tournaments">
          {history.tournaments.map((event) => <FactValue key={event.value} fact={event} />)}
        </FactRow>
      )}
      {displayFacts.map((fact) => (
        <FactRow key={fact.label} label={fact.label}>
          <Text style={styles.value}>{fact.value}{fact.derived ? " · estimated" : ""}</Text>
        </FactRow>
      ))}
      {!!children && <View style={styles.actions}>{children}</View>}
    </CourseDisclosure>
  );
}

function FactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.values}>{children}</View>
    </View>
  );
}

function FactValue({ fact }: { fact: { value: string; detail?: string } }) {
  return (
    <View style={styles.factValue}>
      <Text style={styles.value}>{fact.value}</Text>
      {!!fact.detail && <Text style={styles.detail}>{fact.detail}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  prose: { fontSize: 15, lineHeight: 21, color: tripColors.text, marginVertical: spacing.xs, marginBottom: spacing.sm },
  fact: {
    minHeight: 34, paddingVertical: 7, flexDirection: "row", alignItems: "flex-start", gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: tripColors.divider,
  },
  label: { flexBasis: "32%", color: tripColors.text, fontSize: 14, fontWeight: "600" },
  values: { flex: 1, gap: spacing.sm },
  value: { color: tripColors.text, fontSize: 14 },
  detail: { color: tripColors.secondary, fontSize: 12 },
  factValue: { gap: 2 },
  actions: { marginTop: spacing.xs },
});
