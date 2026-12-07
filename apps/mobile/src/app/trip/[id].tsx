import React from "react";
import { ActivityIndicator } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useTripPlan } from "../../lib/data";
import { StatusScreen } from "../../ui/StatusScreen";
import { TripWorkspace } from "../../ui/TripWorkspace";

export default function TripScreen() {
  const { id, edit, remaining } = useLocalSearchParams<{
    id: string;
    edit?: string;
    remaining?: string;
  }>();
  const trip = useTripPlan(id);
  if (trip.isPending)
    return (
      <ActivityIndicator
        accessibilityLabel="Loading trip"
        style={{ flex: 1 }}
      />
    );
  if (trip.isError && !trip.data)
    return (
      <StatusScreen title="Couldn’t load trip" onRetry={() => trip.refetch()} />
    );
  if (!trip.data)
    return (
      <StatusScreen
        title="Trip unavailable"
        body="It may have been removed or your access may have changed."
      />
    );
  return (
    <TripWorkspace
      key={id}
      plan={trip.data}
      startEditing={edit === "1"}
      remaining={
        remaining && /^\d+$/.test(remaining) ? Number(remaining) : undefined
      }
    />
  );
}
