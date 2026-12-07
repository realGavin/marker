import React, { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  StyleSheet,
  Switch,
  View,
} from "react-native";
import { Text, TextInput } from "./Typography";
import Ionicons from "@expo/vector-icons/Ionicons";
import DateTimePicker from "@react-native-community/datetimepicker";
import { TripPhoto } from "./TripPhoto";
import { skin } from "../skin";
import { colors, spacing, type as skinType, radii, tripColors } from "./theme";

const type = {
  ...skinType,
  title: { ...skinType.title, color: tripColors.text },
  heading: { ...skinType.heading, color: tripColors.text },
  body: { ...skinType.body, color: tripColors.text },
  caption: { ...skinType.caption, color: tripColors.secondary },
  label: { ...skinType.label, color: tripColors.secondary },
};
import { tripDestinationValue } from "../lib/trip-search";
import { dayDate, localDateString } from "../lib/dates";
import { searchAll, type SearchResult } from "../lib/pins";
import type { TripBrief } from "../lib/data";

/** Rotates while a plan is being built — same cadence as the old single-shot form. */
const LOADING_LINES = [
  "Reading the map…",
  "Pacing out your days…",
  "Spacing out the stops…",
  "Putting the route in order…",
];

function LoadingLine() {
  const [i, setI] = useState(0);
  React.useEffect(() => {
    const t = setInterval(
      () => setI((n) => (n + 1) % LOADING_LINES.length),
      2500,
    );
    return () => clearInterval(t);
  }, []);
  return (
    <Text style={{ color: "#FFF", fontSize: 15, fontWeight: "600" }}>
      {LOADING_LINES[i]}
    </Text>
  );
}

/** Labeled +/- numeric control. */
function Stepper({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
}) {
  const set = (next: number) => onChange(Math.min(max, Math.max(min, next)));
  return (
    <View style={styles.stepper}>
      <Text style={type.body}>{label}</Text>
      <View
        style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}
      >
        <Pressable
          style={styles.stepperButton}
          accessibilityLabel={`Decrease ${label}`}
          onPress={() => set(value - 1)}
          hitSlop={6}
        >
          <Ionicons name="remove" size={18} color={colors.primary} />
        </Pressable>
        <Text style={styles.stepperValue}>{value}</Text>
        <Pressable
          style={styles.stepperButton}
          accessibilityLabel={`Increase ${label}`}
          onPress={() => set(value + 1)}
          hitSlop={6}
        >
          <Ionicons name="add" size={18} color={colors.primary} />
        </Pressable>
      </View>
    </View>
  );
}

function ToggleRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Pressable style={styles.toggleRow} onPress={() => onChange(!value)}>
      <Text style={[type.body, { flex: 1 }]}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: "#DADAD6", true: colors.accentFill }}
        thumbColor="#FFF"
      />
    </Pressable>
  );
}

/** A single optional date row: tap to open an inline picker, tap the X to clear. */
function DateRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable style={styles.dateRow} onPress={() => setOpen((o) => !o)}>
        <Ionicons name="calendar-outline" size={16} color={colors.primary} />
        <Text style={[type.body, { flex: 1 }]}>
          {value ? `${label}: ${dayDate(value, 1)}` : label}
        </Text>
        {value && (
          <Pressable hitSlop={8} onPress={() => onChange(null)}>
            <Ionicons
              name="close-circle-outline"
              size={16}
              color={colors.textSecondary}
            />
          </Pressable>
        )}
      </Pressable>
      {open && (
        <DateTimePicker
          value={value ? new Date(value + "T12:00:00") : new Date()}
          mode="date"
          display="inline"
          onChange={(_e, d) => {
            if (d) onChange(localDateString(d));
            setOpen(false);
          }}
        />
      )}
    </View>
  );
}

// Labels say "apart", not "driving" or "under" a drive time — maxHopKm is a
// great-circle distance between stops (no routing data), which underestimates
// real road distance by 20-40%+ in hilly terrain. Same rule that keeps this
// app from showing a booking link or a travel-time estimate for features we
// have no data to back: don't state what we can't support.
const HOP_OPTIONS: Array<{ label: string; km: number | undefined }> = [
  { label: "Any distance", km: undefined },
  { label: "Stops within 50 km", km: 50 },
  { label: "Stops within 100 km", km: 100 },
  { label: "Stops within 200 km", km: 200 },
];

/**
 * The trip brief form: fast when it needs to be (three quick fields, then
 * go), guided when the user wants more control. Style chips are read
 * straight off the active skin's pinFilters/pinFilterGroups — this file
 * never hardcodes a tag's meaning, so a re-skin changes the whole
 * vocabulary for free.
 */
/** A region-input suggestion: only the two kinds a trip's "where to" field means. Never a single place, never a filter chip. */
type RegionSuggestion = Extract<SearchResult, { kind: "city" | "region" }>;

export function TripPlannerForm({
  initialRegion = "",
  initialDays = 3,
  initialStartDate = null,
  initialEndDate = null,
  pending,
  actionLabel = "Build itinerary",
  minimumRounds = 1,
  errorText,
  onSubmit,
  onDraft,
}: {
  initialRegion?: string;
  initialDays?: number;
  initialStartDate?: string | null;
  initialEndDate?: string | null;
  actionLabel?: string;
  minimumRounds?: number;
  pending: boolean;
  errorText: string | null;
  onSubmit: (brief: TripBrief) => void | Promise<void>;
  onDraft?: (brief: TripBrief) => void | Promise<void>;
}) {
  const [region, setRegion] = useState(initialRegion);
  const [days, setDays] = useState(initialDays);
  // Distinct from `days`: a 5-day trip can carry 4 of these and a rest day.
  const [roundsCount, setRoundsCount] = useState(
    Math.max(initialDays, minimumRounds),
  );
  const [startDate, setStartDate] = useState<string | null>(initialStartDate);
  const [endDate, setEndDate] = useState<string | null>(initialEndDate);
  // Auto-open the date row when a caller (the decline "try this window"
  // affordance) hands us dates already — otherwise they'd be set but hidden
  // behind "More options".
  const [groupOpen, setGroupOpen] = useState("Course experience");
  const [expanded, setExpanded] = useState(false);
  const [dated, setDated] = useState(!!initialStartDate);
  const [golfers, setGolfers] = useState(2);
  const [budget, setBudget] = useState("");
  const duration = dated
    ? startDate && endDate
      ? 1 + (Date.parse(endDate) - Date.parse(startDate)) / 86400000
      : 0
    : days;
  const invalid =
    !region.trim() ||
    duration < 1 ||
    duration > 14 ||
    roundsCount > duration * 2 ||
    (budget !== "" &&
      (!/^\d+(\.\d{1,2})?$/.test(budget) || +budget <= 0 || +budget > 1000000));
  // Assist, not a gate: free text always still works (the server resolves
  // it), this just offers real, correctly-spelled places to tap instead of
  // making someone guess a city's exact spelling. Runs over the same bundled,
  // offline index the map screen searches — no network call, and no counts
  // per suggestion (those were deliberately dropped from map search too).
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const suggestions = useMemo<RegionSuggestion[]>(() => {
    const q = region.trim();
    if (q.length < 2) return [];
    // Ask for more than we show: place-name matches interleave with city/
    // region hits in searchAll's ranking, so a low limit can crowd out the
    // very results this field wants. Filter down to city/region, then cap.
    return searchAll(q, { limit: 40 })
      .filter(
        (r): r is RegionSuggestion => r.kind === "city" || r.kind === "region",
      )
      .slice(0, 5);
  }, [region]);
  const [maxHopKm, setMaxHopKm] = useState<number | undefined>(undefined);
  const [selectedStyles, setSelectedStyles] = useState<string[]>([]);
  const [includeWishlist, setIncludeWishlist] = useState(false);
  const [avoidPlayed, setAvoidPlayed] = useState(false);
  const [notes, setNotes] = useState("");
  // Belt-and-suspenders against a double-tap landing two submits before
  // `pending` (React state, not synchronous) has re-rendered the disabled
  // button — same guard as TripConversation's sendingRef, and for the same
  // reason: on the free tier a doubled submit spends two plans against an
  // allowance of one.
  const sendingRef = useRef(false);
  // Released when the submit settles (below) and, belt and braces, whenever
  // `pending` drops. Releasing on settle matters: a guest's submit opens the
  // sign-in sheet and never sets `pending`, which used to leave the button
  // dead after they signed in.
  React.useEffect(() => {
    if (!pending) sendingRef.current = false;
  }, [pending]);

  const toggleStyle = (key: string) => {
    setSelectedStyles((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const submit = (save = onSubmit) => {
    if (sendingRef.current || pending || invalid) return;
    sendingRef.current = true;
    Promise.resolve(
      save({
        region: region.trim(),
        startDate: dated ? startDate : undefined,
        endDate: dated ? endDate : undefined,
        days: duration,
        golfers,
        feeTargetUsd: budget ? Number(budget) : undefined,
        rounds: roundsCount, // engine-purity-ignore: contract field name defined by the plan-trip function
        maxHopKm,
        styles: selectedStyles.length > 0 ? selectedStyles : undefined,
        includeWishlist: includeWishlist || undefined,
        avoidPlayed: avoidPlayed || undefined,
        notes: notes.trim() || undefined,
      }),
    ).finally(() => {
      sendingRef.current = false;
    });
  };

  const pickSuggestion = (s: RegionSuggestion) => {
    setRegion(tripDestinationValue(s));
    setSuggestionsOpen(false);
    Keyboard.dismiss();
  };

  return (
    <View style={styles.form}>
      <Text style={type.title}>
        {expanded ? "Preferences" : "Trip essentials"}
      </Text>
      {!expanded && (
        <>
          <Text style={type.label}>Destination</Text>
          <TextInput
            style={styles.input}
            placeholder="Where to? (city or state)"
            placeholderTextColor={tripColors.secondary}
            value={region}
            onChangeText={(t) => {
              setRegion(t);
              setSuggestionsOpen(true);
            }}
            onFocus={() => setSuggestionsOpen(true)}
            onBlur={() => setSuggestionsOpen(false)}
          />
          {suggestionsOpen && suggestions.length > 0 && (
            <View style={styles.suggestions}>
              {suggestions.map((s, i) => (
                <Pressable
                  key={
                    s.kind === "city"
                      ? `city-${s.city}-${s.region}`
                      : `region-${s.region}`
                  }
                  style={[
                    styles.suggestionRow,
                    i === suggestions.length - 1 && { borderBottomWidth: 0 },
                  ]}
                  onPress={() => pickSuggestion(s)}
                >
                  <Ionicons
                    name={
                      s.kind === "city" ? "location-outline" : "flag-outline"
                    }
                    size={15}
                    color={colors.textSecondary}
                  />
                  <Text style={type.body} numberOfLines={1}>
                    {s.kind === "city"
                      ? `${s.city}, ${s.region}`
                      : s.regionName}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <View style={{ flexDirection: "row", gap: spacing.lg }}>
            {["Flexible dates", "Set dates"].map((label, i) => (
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: dated === !!i }}
                key={label}
                style={styles.dateRow}
                onPress={() => setDated(!!i)}
              >
                <Text
                  style={[
                    type.body,
                    { fontWeight: dated === !!i ? "700" : "400" },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
          {dated ? (
            <>
              <DateRow
                label="Arrival"
                value={startDate}
                onChange={setStartDate}
              />
              <DateRow
                label="Departure"
                value={endDate}
                onChange={setEndDate}
              />
              {startDate && endDate && (
                <Text style={type.caption}>
                  {duration > 0 && duration <= 14
                    ? `${duration} days`
                    : "Choose a stay of 1–14 days."}
                </Text>
              )}
            </>
          ) : (
            <Stepper
              label="Days"
              value={days}
              onChange={setDays}
              min={1}
              max={14}
            />
          )}
          <Stepper
            label="Golfers"
            value={golfers}
            onChange={setGolfers}
            min={1}
            max={32}
          />
          <Stepper
            label="Rounds"
            value={roundsCount}
            onChange={setRoundsCount}
            min={minimumRounds}
            max={28}
          />
          {duration > 0 && roundsCount > duration * 2 && (
            <Text style={type.caption}>Allow at most two rounds per day.</Text>
          )}
          <Text style={type.label}>Green-fee target per golfer</Text>
          <TextInput
            accessibilityLabel="Green-fee target in US dollars for the whole trip"
            style={styles.input}
            keyboardType="decimal-pad"
            placeholder="Whole trip · USD · optional"
            value={budget}
            onChangeText={setBudget}
          />
          {budget !== "" && (
            <Text style={type.caption}>
              {Number(budget) > 0 && Number(budget) <= 1000000
                ? "Spending target. Course prices require confirmation."
                : "Enter a positive amount up to $1,000,000."}
            </Text>
          )}
          <Pressable style={styles.dateRow} onPress={() => setExpanded(true)}>
            <Text style={[type.body, { flex: 1 }]}>Optional preferences</Text>
            <Ionicons name="chevron-forward" size={18} />
          </Pressable>
        </>
      )}
      {expanded && (
        <View style={{ gap: spacing.sm }}>
          {Object.entries({
            "Course experience": [
              "coastal",
              "wooded",
              "open",
              "desert",
              "mountain",
              "9",
              "18",
            ],
            Challenge: ["hilly", "windy", "short", "long"],
            Travel: ["walkable"],
            Access: ["public", "private"],
          }).map(([group, keys]) => (
            <View key={group} style={{ marginTop: spacing.md }}>
              <Pressable
                style={styles.dateRow}
                accessibilityState={{ expanded: groupOpen === group }}
                onPress={() => setGroupOpen(groupOpen === group ? "" : group)}
              >
                <Text style={[type.heading, { flex: 1 }]}>{group}</Text>
                <Ionicons
                  name={groupOpen === group ? "chevron-up" : "chevron-down"}
                  size={16}
                />
              </Pressable>
              {groupOpen === group && (
                <>
                  {group === "Course experience" && (
                    <TripPhoto slug="bandon-dunes-golf-resort-or" height={96} />
                  )}
                  {skin.tripStyles
                    .filter((s) => keys.includes(s.key))
                    .map((s) => (
                      <Pressable
                        key={s.key}
                        accessibilityRole="checkbox"
                        accessibilityState={{
                          checked: selectedStyles.includes(s.key),
                        }}
                        style={styles.dateRow}
                        onPress={() => toggleStyle(s.key)}
                      >
                        <Text style={[type.body, { flex: 1 }]}>{s.label}</Text>
                        <Ionicons
                          name={
                            selectedStyles.includes(s.key)
                              ? "checkmark-circle"
                              : "ellipse-outline"
                          }
                          size={18}
                          color={
                            selectedStyles.includes(s.key)
                              ? colors.accent
                              : colors.textSecondary
                          }
                        />
                      </Pressable>
                    ))}
                  {group === "Travel" &&
                    HOP_OPTIONS.map((o) => (
                      <Pressable
                        key={o.label}
                        style={styles.dateRow}
                        onPress={() => setMaxHopKm(o.km)}
                      >
                        <Text style={[type.body, { flex: 1 }]}>
                          {o.km ? `Within ${o.km} km straight-line` : o.label}
                        </Text>
                        {maxHopKm === o.km && (
                          <Ionicons name="checkmark" size={18} />
                        )}
                      </Pressable>
                    ))}
                </>
              )}
            </View>
          ))}
          <Pressable
            style={styles.dateRow}
            onPress={() => setGroupOpen("Personal")}
          >
            <Text style={type.heading}>Personal preferences</Text>
          </Pressable>
          {groupOpen === "Personal" && (
            <>
              <ToggleRow
                label={`Include places from my ${skin.vocab.wantTo.toLowerCase()} list`}
                value={includeWishlist}
                onChange={setIncludeWishlist}
              />
              <ToggleRow
                label={`Skip ${skin.vocab.places} I've already ${skin.vocab.visited.toLowerCase()}`}
                value={avoidPlayed}
                onChange={setAvoidPlayed}
              />

              <TextInput
                style={[styles.input, { minHeight: 60 }]}
                placeholder={skin.vocab.tripNotesHint}
                placeholderTextColor={colors.textSecondary}
                value={notes}
                onChangeText={setNotes}
                multiline
              />
            </>
          )}
          <Pressable style={styles.generate} onPress={() => setExpanded(false)}>
            <Text style={styles.generateText}>Done</Text>
          </Pressable>
        </View>
      )}

      {!expanded && (
        <>
          <Pressable
            accessibilityRole="button"
            style={[styles.generate, (pending || invalid) && { opacity: 0.5 }]}
            onPress={() => submit()}
            disabled={pending || invalid}
          >
            {pending ? (
              <View
                style={{ flexDirection: "row", gap: 10, alignItems: "center" }}
              >
                <ActivityIndicator color="#FFF" />
                <LoadingLine />
              </View>
            ) : (
              <Text style={styles.generateText}>{actionLabel}</Text>
            )}
          </Pressable>
          {onDraft && (
            <Pressable
              accessibilityRole="button"
              style={styles.saveDraft}
              disabled={pending || invalid}
              onPress={() => submit(onDraft)}
            >
              <Text style={type.body}>Create a draft</Text>
            </Pressable>
          )}
        </>
      )}
      {errorText ? (
        <Text style={[type.caption, { color: "#B4552D" }]}>{errorText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  suggestions: {
    borderWidth: 1,
    borderColor: tripColors.divider,
    borderRadius: radii.control,
    backgroundColor: tripColors.surface,
    marginTop: -spacing.sm + 2,
    overflow: "hidden",
  },
  suggestionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
  },
  input: {
    borderWidth: 1,
    borderColor: tripColors.divider,
    borderRadius: radii.control,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    backgroundColor: tripColors.surface,
    color: tripColors.text,
    fontSize: 15,
  },
  stepper: {
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tripColors.divider,
    paddingVertical: spacing.xs,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  stepperButton: {
    width: 44,
    height: 44,
    borderRadius: radii.card,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#E8EAEE",
  },
  stepperValue: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textPrimary,
    minWidth: 20,
    textAlign: "center",
  },
  expandRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: spacing.xs,
  },
  expandText: { fontSize: 13, fontWeight: "700", color: colors.primary },
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    minHeight: 44,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  optionChip: {
    paddingHorizontal: spacing.sm,
    height: 30,
    borderRadius: radii.control,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tripColors.surface,
  },
  optionChipActive: { backgroundColor: colors.primary },
  optionChipText: { fontSize: 12, fontWeight: "600", color: colors.primary },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing.xs,
  },
  generate: {
    height: 50,
    borderRadius: radii.card,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
    marginTop: spacing.xs,
  },
  generateText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  saveDraft: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
