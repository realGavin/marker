import React from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { TripRecommendations } from "../ui/TripRecommendations";

export default function TripCourseRecommendations() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const openDraft = (tripId: string) => router.dismissTo({ pathname: "/trip/[id]", params: { id: tripId } });
  return (
    <TripRecommendations
      key={id}
      initialTripId={id}
      onOpenTrip={openDraft}
      backTitle={id ? "Trip draft" : "Trips"}
      onBack={() => {
        if (id) openDraft(id);
        else router.dismissTo("/trips");
      }}
    />
  );
}
