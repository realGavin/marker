-- ============================================================================
-- published_trips.my_vote — has the CALLER already voted for this trip?
--
-- The community feed's vote button had no way to start in the right state:
-- trip_votes is select-own, but fetching it is a second round trip per feed
-- load. This appends one boolean column to the view.
--
-- Safe: it is keyed on auth.uid() (the request JWT, which a definer view still
-- sees), so it only ever reveals the caller's own vote -- information they can
-- already read from trip_votes under "trip_votes: read own". Who else voted is
-- not exposed. With no JWT it is false everywhere, and the view stays revoked
-- from anon regardless (see 20260808000001).
--
-- Cheap: one EXISTS per row on trip_votes' primary key (trip_id, user_id).
--
-- CREATE OR REPLACE VIEW may only APPEND columns, so every existing column is
-- repeated verbatim, in order, with my_vote last. Grants on the view are kept
-- by CREATE OR REPLACE.
-- ============================================================================

begin;

create or replace view public.published_trips
with (security_invoker = false) as
  select
    t.id,
    coalesce(t.publish_title, t.title) as title,
    coalesce(t.publish_summary, t.itinerary ->> 'summary') as summary,
    p.handle as author_handle,
    t.user_id as author_id,
    public.itinerary_day_count(t.itinerary) as days,
    public.itinerary_stop_count(t.itinerary) as stops,
    coalesce(v.votes, 0) as votes,
    t.editor_pick,
    t.published_at,
    t.itinerary,
    exists (
      select 1 from public.trip_votes mv
       where mv.trip_id = t.id and mv.user_id = auth.uid()
    ) as my_vote
  from public.trip_plans t
  join public.profiles p on p.id = t.user_id
  left join (
    select trip_id, count(*)::int as votes
    from public.trip_votes
    group by trip_id
  ) v on v.trip_id = t.id
  where t.published_at is not null
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = t.user_id)
         or (b.blocked_id = auth.uid() and b.blocker_id = t.user_id)
    );

-- Re-assert (unchanged) so this file is correct on its own.
revoke all on public.published_trips from anon;
grant select on public.published_trips to authenticated;

commit;
