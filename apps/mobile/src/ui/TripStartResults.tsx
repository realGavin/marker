import React, { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Pin } from "../lib/pins";
import {
  maxTripStartCourses,
  searchTripStarts,
  tripCourseAccessLabel,
  tripDestinationLabel,
  tripDestinationValue,
} from "../lib/trip-search";
import { skin } from "../skin";
import { CourseThumbnail } from "./TripPhoto";
import { Text } from "./Typography";
import { tripColors } from "./theme";

const ideaCourseSlugs = [...new Set(skin.tripTemplates.flatMap((idea) => idea.placeSlugs))];

export function TripStartResults({
  query, chosen, busy = false, onChooseDestination, onViewCourse, onToggleCourse,
}: {
  query: string;
  chosen: readonly Pin[];
  busy?: boolean;
  onChooseDestination: (destination: string) => void;
  onViewCourse: (course: Pin) => void;
  onToggleCourse: (course: Pin) => void;
}) {
  const term = query.trim();
  const { destinations, courseHeading, courses } = useMemo(
    () => searchTripStarts(term.length >= 2 ? term : "", ideaCourseSlugs),
    [term],
  );
  const selectedSlugs = new Set(chosen.map((course) => course.slug));

  return (
    <>
      {!!chosen.length && (
        <View style={styles.results}>
          <Text accessibilityRole="header" style={styles.groupTitle}>
            Must-play courses
          </Text>
          {chosen.map((course) => (
            <View key={course.slug} style={styles.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View ${course.name}`}
                style={styles.courseLink}
                disabled={busy}
                onPress={() => onViewCourse(course)}
              >
                <Text style={styles.rowTitle}>{course.name}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${course.name} from must-play courses`}
                disabled={busy}
                onPress={() => onToggleCourse(course)}
                style={styles.icon}
              >
                <Ionicons name="close" size={19} color={tripColors.secondary} />
              </Pressable>
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            style={styles.primary}
            disabled={busy}
            onPress={() => onChooseDestination([chosen[0].city, chosen[0].region].filter(Boolean).join(", "))}
          >
            <Text style={styles.primaryText}>Continue</Text>
          </Pressable>
        </View>
      )}

      {term.length >= 2 && (
        <>
          {!!destinations.length && (
            <View style={styles.results}>
              <Text accessibilityRole="header" style={styles.groupTitle}>
                Destinations
              </Text>
              {destinations.map((item) => {
                const label = tripDestinationLabel(item);
                return (
                  <Pressable
                    key={label}
                    style={styles.row}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    disabled={busy}
                    onPress={() =>
                      onChooseDestination(tripDestinationValue(item))
                    }
                  >
                    <Ionicons
                      name="location-outline"
                      size={21}
                      color={tripColors.accent}
                    />
                    <Text style={styles.rowTitle}>{label}</Text>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={tripColors.secondary}
                    />
                  </Pressable>
                );
              })}
            </View>
          )}
          {!!courses.length && (
            <View style={styles.results}>
              <Text accessibilityRole="header" style={styles.groupTitle}>
                {courseHeading}
              </Text>
              {courses.map((course) => {
                const selected = selectedSlugs.has(course.slug);
                const access = tripCourseAccessLabel(course);
                return (
                  <View key={course.slug} style={styles.row}>
                    <Pressable
                      style={styles.courseLink}
                      accessibilityRole="button"
                      accessibilityLabel={[
                        `View ${course.name}`, course.city, course.region, access,
                      ].filter(Boolean).join(", ")}
                      disabled={busy}
                      onPress={() => onViewCourse(course)}
                    >
                      <CourseThumbnail slug={course.slug} width={74} height={44} />
                      <View style={styles.rowText}>
                        <Text style={styles.courseTitle}>{course.name}</Text>
                        <Text style={styles.metadata}>
                          {[course.city, course.region].filter(Boolean).join(", ")}
                        </Text>
                        {access && <Text style={styles.metadata}>{access}</Text>}
                      </View>
                    </Pressable>
                    <Pressable
                      style={styles.icon}
                      accessibilityRole="button"
                      accessibilityLabel={selected
                        ? `Remove ${course.name} from must-play courses`
                        : `Add ${course.name} to must-play courses`}
                      accessibilityState={{ selected }}
                      disabled={busy || (!selected && chosen.length >= maxTripStartCourses)}
                      onPress={() => onToggleCourse(course)}
                    >
                      <Ionicons
                        name={selected ? "checkmark" : "add"}
                        size={20}
                        color={selected ? tripColors.accent : tripColors.secondary}
                      />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
          {!destinations.length && !courses.length && (
            <Text style={styles.metadata}>
              No matching destinations or courses.
            </Text>
          )}
          {!destinations.length && !courses.length && (
            <Pressable
              accessibilityRole="button"
              style={styles.row}
              onPress={() => onChooseDestination(term)}
            >
              <Text style={styles.rowTitle}>
                Use “{term}” as a destination
              </Text>
              <Ionicons
                name="chevron-forward"
                size={16}
                color={tripColors.secondary}
              />
            </Pressable>
          )}
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  icon: { width: 44, minHeight: 44, justifyContent: "center", alignItems: "center" },
  metadata: { color: tripColors.secondary, fontSize: 14, lineHeight: 20 },
  results: { paddingTop: 4, gap: 4 },
  groupTitle: {
    color: tripColors.secondary,
    fontSize: 17,
    fontWeight: "700",
    marginBottom: 4,
  },
  row: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
  },
  rowText: { flex: 1 },
  courseLink: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12 },
  rowTitle: {
    flex: 1,
    color: tripColors.text,
    fontSize: 16,
    fontWeight: "600",
  },
  courseTitle: { color: tripColors.text, fontSize: 16, fontWeight: "600" },
  primary: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
    backgroundColor: tripColors.text,
    borderRadius: 12,
  },
  primaryText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
});
