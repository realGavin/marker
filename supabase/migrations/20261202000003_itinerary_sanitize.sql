-- ============================================================================
-- TRIP ITINERARIES WRITTEN BY CLIENTS ARE RE-GROUNDED AND BOUNDED.
--
-- THE HOLE. trip_plans.itinerary is writable by the owner and by every member
-- ("trip_plans: update own or member" + the itinerary column grants in
-- 20260828000003), and adopt_trip() copies a published itinerary verbatim. None
-- of those paths validated it. Anyone could publish stops with invented names,
-- slugs and "why" text, or a multi-megabyte blob, and every adopter would see it
-- rendered exactly like a grounded plan. That breaks the planner's founding rule
-- (client renders DB rows, never model or user claims about courses).
--
-- THE FIX. public.sanitize_itinerary() rebuilds an itinerary from scratch:
--   * top level: only {summary, days}; anything else is dropped.
--   * days: at most 14 (plan-trip clamps days to 1..14); each day is rebuilt as
--     {day, note, seasonNote?, places}. `day` is kept if it is a number in 1..14,
--     else it becomes the day's position.
--   * stops: at most 8 per day. A stop survives only if its `id` is a real
--     public.places row; slug/name/city/region are then OVERWRITTEN from that
--     row, so a forged name cannot survive. Kept optional keys: `why` (plain
--     text, <= 280 chars) and `nextHopKm` (kept only if a JSON number in
--     0..20000 -- half the Earth's circumference). Everything else is dropped.
--   * free text: control / bidi / zero-width characters and markup stripped
--     (public.plain_text from 20260808000001), then capped: why 280, day note
--     500, seasonNote 500, summary 1000. plan-trip's own caps are smaller (why
--     160, note 400, summary 900), so a server-written plan round-trips through
--     a client edit without being truncated.
--
-- WHO IS SANITISED. Every INSERT/UPDATE whose JWT role is not the service role
-- (private.is_service_role(), which reads request.jwt.claims rather than
-- current_user). That is deliberate: SECURITY DEFINER functions acting for a
-- user -- adopt_trip(), publish_trip() -- run as the function owner but keep the
-- caller's JWT, so their writes ARE sanitised. The plan-trip edge function
-- writes with the service key and its own validation gate, and is untouched.
-- Sanitising runs on every non-service UPDATE, not only when itinerary changes,
-- so publishing a pre-existing (legacy, unsanitised) private trip cleans it.
--
-- TRIGGER ORDER. Postgres fires same-event triggers by name. The name
-- trip_plans_clean_itinerary sorts before trip_plans_conversation_guard, so the
-- guard's version bump compares the SANITISED itinerary to the old one.
--
-- BACKFILL. Already-published itineraries are cleaned once, here (they are the
-- ones visible to other users via published_trips and adoptable). Private rows
-- are cleaned on their next client write or on publish.
-- ============================================================================

begin;

create or replace function public.sanitize_itinerary_text(raw text, max_len int)
returns text language sql immutable
set search_path = public, pg_temp as $$
  select coalesce(
    left(
      public.plain_text(
        -- zero-width, bidi-override and BOM characters; plain_text handles
        -- [:cntrl:], markup and whitespace runs.
        regexp_replace(coalesce(raw, ''),
          '[​-‏‪-‮⁠-⁩﻿]', '', 'g')
      ),
      max_len
    ),
    ''
  )
$$;

create or replace function public.sanitize_itinerary(it jsonb)
returns jsonb language plpgsql stable
set search_path = public, pg_temp as $$
declare
  k_max_days      constant int := 14;
  k_max_stops     constant int := 8;
  k_max_why       constant int := 280;
  k_max_note      constant int := 500;
  k_max_season    constant int := 500;
  k_max_summary   constant int := 1000;
  k_max_hop_km    constant numeric := 20000;
  k_uuid_re       constant text :=
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_days    jsonb := '[]'::jsonb;
  v_day     jsonb;
  v_ord     bigint;
  v_stop    jsonb;
  v_places  jsonb;
  v_n       int;
  v_place   record;
  v_out     jsonb;
  v_text    text;
  v_num     numeric;
  v_dayno   int;
  v_newday  jsonb;
begin
  if it is null or jsonb_typeof(it) <> 'object' then
    return jsonb_build_object('summary', '', 'days', '[]'::jsonb);
  end if;

  if jsonb_typeof(it -> 'days') = 'array' then
    for v_day, v_ord in
      select e, o from jsonb_array_elements(it -> 'days') with ordinality as t(e, o)
       order by o limit k_max_days
    loop
      continue when jsonb_typeof(v_day) <> 'object';

      v_places := '[]'::jsonb;
      v_n := 0;
      if jsonb_typeof(v_day -> 'places') = 'array' then
        for v_stop in
          select e from jsonb_array_elements(v_day -> 'places') with ordinality as t(e, o)
           order by o
        loop
          exit when v_n >= k_max_stops;
          continue when jsonb_typeof(v_stop) <> 'object'
                     or jsonb_typeof(v_stop -> 'id') <> 'string'
                     or (v_stop ->> 'id') !~ k_uuid_re;

          select p.id, p.slug, p.name, p.city, p.region into v_place
            from public.places p where p.id = (v_stop ->> 'id')::uuid;
          continue when not found;

          v_out := jsonb_build_object(
            'id', v_place.id, 'slug', v_place.slug, 'name', v_place.name,
            'city', v_place.city, 'region', v_place.region);

          if jsonb_typeof(v_stop -> 'why') = 'string' then
            v_text := public.sanitize_itinerary_text(v_stop ->> 'why', k_max_why);
            if v_text <> '' then v_out := v_out || jsonb_build_object('why', v_text); end if;
          end if;

          if jsonb_typeof(v_stop -> 'nextHopKm') = 'number' then
            v_num := (v_stop ->> 'nextHopKm')::numeric;
            if v_num >= 0 and v_num <= k_max_hop_km then
              v_out := v_out || jsonb_build_object('nextHopKm', v_num);
            end if;
          end if;

          v_places := v_places || jsonb_build_array(v_out);
          v_n := v_n + 1;
        end loop;
      end if;

      v_dayno := v_ord::int;
      if jsonb_typeof(v_day -> 'day') = 'number' then
        v_num := round((v_day ->> 'day')::numeric);
        if v_num between 1 and k_max_days then v_dayno := v_num::int; end if;
      end if;

      v_newday := jsonb_build_object(
        'day', v_dayno,
        'note', case when jsonb_typeof(v_day -> 'note') = 'string'
                     then public.sanitize_itinerary_text(v_day ->> 'note', k_max_note)
                     else '' end,
        'places', v_places);
      if jsonb_typeof(v_day -> 'seasonNote') = 'string' then
        v_text := public.sanitize_itinerary_text(v_day ->> 'seasonNote', k_max_season);
        if v_text <> '' then v_newday := v_newday || jsonb_build_object('seasonNote', v_text); end if;
      end if;

      v_days := v_days || jsonb_build_array(v_newday);
    end loop;
  end if;

  return jsonb_build_object(
    'summary', case when jsonb_typeof(it -> 'summary') = 'string'
                    then public.sanitize_itinerary_text(it ->> 'summary', k_max_summary)
                    else '' end,
    'days', v_days);
end $$;

-- Plain (not SECURITY DEFINER), like the other trip_plans guards: it must see
-- the caller's JWT, and places is public-read so no elevated read is needed.
create or replace function public.trip_plans_clean_itinerary()
returns trigger language plpgsql
set search_path = public, private, pg_temp as $$
begin
  if private.is_service_role() then
    return new;
  end if;
  new.itinerary := public.sanitize_itinerary(new.itinerary);
  return new;
end $$;

drop trigger if exists trip_plans_clean_itinerary on public.trip_plans;
create trigger trip_plans_clean_itinerary
  before insert or update on public.trip_plans
  for each row execute function public.trip_plans_clean_itinerary();

-- One-time clean of what other users can already see and adopt. Runs as the
-- migration session (service), so the trigger above passes it through and the
-- conversation guard bumps `version` for every row it changes.
update public.trip_plans
   set itinerary = public.sanitize_itinerary(itinerary)
 where published_at is not null
   and itinerary is distinct from public.sanitize_itinerary(itinerary);

commit;
