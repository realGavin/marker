-- ============================================================================
-- V2 §4.10 — FOR COURSES (paid). Managers, Stripe-backed subscriptions, drone
-- tours, anonymous per-day event counts, and the manager RPCs.
--
-- WHY THIS FILE IS FIRST in the 20261201 set (the contract lists it last):
-- private.is_course_manager() and private.course_has_feature() are referenced
-- by RLS policies and RPCs in the later V2 files (course_notices, booking
-- channels, rank_courses' featured slot). A policy cannot reference a function
-- that does not exist yet, and a LANGUAGE sql helper validates its body at
-- CREATE time, so the tables those helpers read have to exist first.
--
-- House rules carried over from 20260808000001 / 20260828000002:
--   * every user table: RLS on, default deny, explicit revoke from anon and
--     authenticated (Supabase's default privileges grant ALL on new tables);
--   * helpers that touch rows live in schema `private` (not exposed by
--     PostgREST), SECURITY DEFINER with search_path pinned to '';
--   * RPCs re-check auth.uid() themselves and raise short snake_case codes.
--     NEW codes in this file: not_manager | feature_required | invalid_kind |
--     invalid_range (plus the existing not_signed_in | not_found).
--
-- WRITE PATHS, by design:
--   course_managers       service role only (ops verifies ownership by hand)
--   course_subscriptions  service role only — the stripe-webhook edge function
--   course_tours          service role only
--   course_events         track_course_event() (authenticated) and
--                         track_embed_view() (service role, via track-embed)
-- ============================================================================

begin;

-- ------------------------------------------------------------ course_managers
create table if not exists public.course_managers (
  place_id uuid not null references public.places (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (place_id, user_id)
);

create index if not exists course_managers_user_idx on public.course_managers (user_id);

alter table public.course_managers enable row level security;

drop policy if exists "course_managers: read own" on public.course_managers;
create policy "course_managers: read own" on public.course_managers
  for select using (auth.uid() = user_id);
-- No write policy, no write grant. A manager row is a claim of ownership over
-- a public listing; it is never self-service.

revoke all on public.course_managers from anon, authenticated;
grant select on public.course_managers to authenticated;

-- ------------------------------------------------------- course_subscriptions
create table if not exists public.course_subscriptions (
  place_id uuid primary key references public.places (id) on delete cascade,
  plan text not null check (plan in ('tour', 'pro')),
  status text not null check (status in ('active', 'past_due', 'canceled')),
  current_period_end timestamptz,
  stripe_customer_id text check (char_length(stripe_customer_id) <= 255),
  stripe_subscription_id text check (char_length(stripe_subscription_id) <= 255),
  updated_at timestamptz not null default now()
);

alter table public.course_subscriptions enable row level security;

drop trigger if exists course_subscriptions_updated on public.course_subscriptions;
create trigger course_subscriptions_updated before update on public.course_subscriptions
  for each row execute function public.set_updated_at();

revoke all on public.course_subscriptions from anon, authenticated;
-- The read policy needs private.is_course_manager(), defined below; the
-- select grant is issued with it.

-- ------------------------------------------------------------- course_tours
create table if not exists public.course_tours (
  place_id uuid primary key references public.places (id) on delete cascade,
  kind text not null check (kind in ('drone_video', 'photoreal_3d')),
  manifest_url text check (char_length(manifest_url) <= 500),
  published boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.course_tours enable row level security;

drop policy if exists "course_tours: public read published" on public.course_tours;
create policy "course_tours: public read published" on public.course_tours
  for select using (published);

drop trigger if exists course_tours_updated on public.course_tours;
create trigger course_tours_updated before update on public.course_tours
  for each row execute function public.set_updated_at();

revoke all on public.course_tours from anon, authenticated;
grant select on public.course_tours to anon, authenticated;

-- ------------------------------------------------------------- course_events
-- Per-day counters. No user id, ever: the only per-user trace is the dedupe
-- ledger in `private`, which no client role can read.
create table if not exists public.course_events (
  place_id uuid not null references public.places (id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('view', 'save', 'booking_click', 'tour_view', 'embed_view')),
  channel text not null default '' check (char_length(channel) <= 40),
  count int not null default 0 check (count >= 0),
  primary key (place_id, day, kind, channel)
);

alter table public.course_events enable row level security;
-- No policies: clients never read raw counters. Managers read them through
-- course_analytics(), which checks the manager AND the analytics feature.
revoke all on public.course_events from anon, authenticated;

-- Dedupe ledgers. In `private` so PostgREST cannot expose them even by
-- accident; RLS on and every privilege revoked so a future grant still denies.
create table if not exists private.course_event_seen (
  user_id uuid not null references public.profiles (id) on delete cascade,
  place_id uuid not null references public.places (id) on delete cascade,
  kind text not null,
  day date not null,
  primary key (user_id, place_id, kind, day)
);
create index if not exists course_event_seen_day_idx on private.course_event_seen (day);

create table if not exists private.embed_view_seen (
  visitor_hash text not null check (char_length(visitor_hash) = 64),
  place_id uuid not null references public.places (id) on delete cascade,
  day date not null,
  primary key (visitor_hash, place_id, day)
);
create index if not exists embed_view_seen_day_idx on private.embed_view_seen (day);

alter table private.course_event_seen enable row level security;
alter table private.embed_view_seen enable row level security;
revoke all on private.course_event_seen from public, anon, authenticated, service_role;
revoke all on private.embed_view_seen from public, anon, authenticated, service_role;

-- ================================================================ helpers
-- Both answer only about auth.uid() (is_course_manager) or about a public fact
-- (whether a course has a paid feature, which the Featured label discloses
-- anyway), so neither is an oracle about other users.

create or replace function private.is_course_manager(place uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.course_managers m
    where m.place_id = place and m.user_id = auth.uid()
  )
$$;

-- Plan features. Active status AND an unexpired period are both required: a
-- webhook that never arrives (Stripe outage, deleted endpoint) must not leave a
-- course featured forever.
--   tour -> drone_tour, embed, analytics
--   pro  -> tour's features + featured, condition_feed
create or replace function private.course_has_feature(place uuid, feature text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.course_subscriptions s
    where s.place_id = place
      and s.status = 'active'
      and s.current_period_end > now()
      and case s.plan
            when 'tour' then feature = any (array['drone_tour', 'embed', 'analytics'])
            when 'pro'  then feature = any (array['drone_tour', 'embed', 'analytics',
                                                  'featured', 'condition_feed'])
            else false
          end
  )
$$;

-- EXECUTE stays with the client roles on purpose (see 20260808000001's schema
-- note): RLS policy expressions run with the caller's privileges.
revoke all on function private.is_course_manager(uuid) from public;
revoke all on function private.course_has_feature(uuid, text) from public;
grant execute on function private.is_course_manager(uuid) to anon, authenticated, service_role;
grant execute on function private.course_has_feature(uuid, text) to anon, authenticated, service_role;

-- Managers can see their own course's subscription (plan, status, renewal) on
-- the dashboard. Still no write path for anyone but the service role.
drop policy if exists "course_subscriptions: managers read" on public.course_subscriptions;
create policy "course_subscriptions: managers read" on public.course_subscriptions
  for select using (private.is_course_manager(place_id));
grant select on public.course_subscriptions to authenticated;

-- ===================================================================== RPCs

-- ------------------------------------------------------- track_course_event
-- Deduped per (user, place, kind, day). Returns true when the event counted.
-- embed_view is NOT accepted here: it is the anonymous counter, written only by
-- the track-embed edge function via track_embed_view(). Letting a signed-in
-- client post embed_view would let any account inflate a course's embed stats.
create or replace function public.track_course_event(place uuid, kind text, channel text default '')
returns boolean language plpgsql security definer
set search_path = '' as $$
declare
  v_kind    text := lower(btrim(coalesce(kind, '')));
  v_channel text := lower(btrim(coalesce(channel, '')));
  v_rows    int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if v_kind not in ('view', 'save', 'booking_click', 'tour_view') then
    raise exception 'invalid_kind';
  end if;

  -- A channel only means something on a booking click, and there it must be a
  -- known partner — free text here would be a write-anything field that lands
  -- on a manager's dashboard.
  if v_kind = 'booking_click' then
    if v_channel not in ('', 'golfnow', 'supreme_golf', 'teeitup', 'foreup', 'chronogolf',
                         'lightspeed', 'ezlinks', 'course_site') then
      raise exception 'invalid_channel';
    end if;
  else
    v_channel := '';
  end if;

  if not exists (select 1 from public.places p where p.id = place) then
    raise exception 'not_found';
  end if;

  insert into private.course_event_seen (user_id, place_id, kind, day)
  values (auth.uid(), place, v_kind, current_date)
  on conflict do nothing;
  get diagnostics v_rows = row_count;

  if v_rows > 0 then
    insert into public.course_events as e (place_id, day, kind, channel, count)
    values (place, current_date, v_kind, v_channel, 1)
    on conflict on constraint course_events_pkey do update set count = e.count + 1;
  end if;

  -- Opportunistic pruning of the ledger (1% of calls): yesterday's rows are
  -- needed for nothing. Keeps the table at ~one day of distinct triples
  -- without a cron job.
  if random() < 0.01 then
    delete from private.course_event_seen s where s.day < current_date - 1;
  end if;

  return v_rows > 0;
end $$;

revoke all on function public.track_course_event(uuid, text, text) from public, anon;
grant execute on function public.track_course_event(uuid, text, text) to authenticated, service_role;

-- --------------------------------------------------------- track_embed_view
-- Service role only (the track-embed edge function). The function hashes
-- ip + EMBED_HASH_SALT + day itself; only the hex digest ever reaches the DB,
-- so no IP address is stored anywhere.
create or replace function public.track_embed_view(slug text, visitor_hash text)
returns boolean language plpgsql security definer
set search_path = '' as $$
declare
  v_place uuid;
  v_hash  text := visitor_hash;
  v_rows  int;
begin
  if not private.is_service_role() then raise exception 'not_authorized'; end if;
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_hash';
  end if;

  select p.id into v_place from public.places p
   where p.slug = track_embed_view.slug and p.niche_id = 'golf';
  if v_place is null then raise exception 'not_found'; end if;

  insert into private.embed_view_seen (visitor_hash, place_id, day)
  values (v_hash, v_place, current_date)
  on conflict do nothing;
  get diagnostics v_rows = row_count;

  if v_rows > 0 then
    insert into public.course_events as e (place_id, day, kind, channel, count)
    values (v_place, current_date, 'embed_view', '', 1)
    on conflict on constraint course_events_pkey do update set count = e.count + 1;
  end if;

  if random() < 0.01 then
    delete from private.embed_view_seen s where s.day < current_date - 1;
  end if;

  return v_rows > 0;
end $$;

revoke all on function public.track_embed_view(text, text) from public, anon, authenticated;
grant execute on function public.track_embed_view(text, text) to service_role;

-- -------------------------------------------------------- my_managed_courses
create or replace function public.my_managed_courses()
returns table (place_id uuid, slug text, name text, city text, region text, role text,
               plan text, status text, current_period_end timestamptz, features text[])
language sql stable security definer
set search_path = '' as $$
  select p.id, p.slug, p.name, p.city, p.region, m.role,
         s.plan, s.status, s.current_period_end,
         array(
           select f from unnest(array['drone_tour', 'embed', 'analytics', 'featured',
                                      'condition_feed']) f
           where private.course_has_feature(p.id, f)
         )
  from public.course_managers m
  join public.places p on p.id = m.place_id
  left join public.course_subscriptions s on s.place_id = m.place_id
  where m.user_id = auth.uid()
  order by p.name, p.id
$$;

revoke all on function public.my_managed_courses() from public, anon;
grant execute on function public.my_managed_courses() to authenticated;

-- ---------------------------------------------------------- course_analytics
create or replace function public.course_analytics(place uuid, from_day date, to_day date)
returns table (day date, kind text, channel text, count int)
language plpgsql stable security definer
set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if not private.is_course_manager(place) then raise exception 'not_manager'; end if;
  if not private.course_has_feature(place, 'analytics') then
    raise exception 'feature_required';
  end if;
  if from_day is null or to_day is null or from_day > to_day
     or to_day - from_day > 366 then
    raise exception 'invalid_range';
  end if;

  return query
    select e.day, e.kind, e.channel, e.count
    from public.course_events e
    where e.place_id = place and e.day between from_day and to_day
    order by e.day, e.kind, e.channel;
end $$;

revoke all on function public.course_analytics(uuid, date, date) from public, anon;
grant execute on function public.course_analytics(uuid, date, date) to authenticated;

commit;
