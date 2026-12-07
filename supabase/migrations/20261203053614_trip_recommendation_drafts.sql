-- Save the first course and the new, empty itinerary in the same owner-scoped insert.
grant insert (shortlisted) on public.trip_plans to authenticated;
