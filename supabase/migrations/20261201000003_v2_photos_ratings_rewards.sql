-- ============================================================================
-- V2 §4.3 / §4.4 / §4.9 — GOLFER PHOTOS, HOLE RATINGS, COMMUNITY REWARDS.
--
-- Golfer photos are the first user-uploaded IMAGES in Marker. Flow:
--   1. device uploads to Storage bucket `course-photos` (private) at
--      {auth.uid()}/{uuid}.jpg — the storage policy below allows inserts into
--      the caller's own folder and nothing else;
--   2. device calls submit_course_photo(); the row is ALWAYS 'pending';
--   3. a human approves via the moderate-photo edge function (service role),
--      which copies the object to R2 ugc/{id}.jpg and sets public_url +
--      status = 'approved';
--   4. the approval trigger adds a hole_views row (tee photos on a known hole)
--      and a reward_events row.
--
-- Rewards are written ONLY by SECURITY DEFINER triggers in this file. No client
-- role holds INSERT on reward_events, and every reward is unique per
-- (user, kind, ref_id), so re-rating a hole, re-approving a photo or refreshing
-- a condition report never pays twice.
--
-- NEW error codes: invalid_kind | invalid_hole | invalid_heading | invalid_path |
-- not_uploaded | duplicate_photo | too_many_photos | immutable_column
-- (plus the existing not_signed_in | not_found | content_suspended |
-- not_authorized). report_content() gains target type 'photo'.
-- ============================================================================

begin;

-- ============================================================= course_photos
create table if not exists public.course_photos (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  hole_id uuid references public.holes (id) on delete set null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  storage_path text not null unique check (char_length(storage_path) <= 200),
  public_url text check (char_length(public_url) <= 500),
  kind text not null check (kind in ('tee_view', 'general')),
  heading_deg real check (heading_deg >= 0 and heading_deg < 360),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reject_reason text check (char_length(reject_reason) <= 300),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists course_photos_user_idx on public.course_photos (user_id, created_at);
create index if not exists course_photos_place_idx
  on public.course_photos (place_id, hole_id) where status = 'approved';
create index if not exists course_photos_pending_idx
  on public.course_photos (created_at) where status = 'pending';

alter table public.course_photos enable row level security;

-- Own rows (any status), or approved rows whose author is not on either side of
-- a block with the caller. is_blocked_pair(null, x) is false, so a signed-out
-- reader sees approved photos — which is why the table is NOT granted to anon:
-- "sign out" must not be a block bypass (same reasoning as published_trips).
drop policy if exists "course_photos: read own or approved" on public.course_photos;
create policy "course_photos: read own or approved" on public.course_photos
  for select using (
    auth.uid() = user_id
    or (status = 'approved' and not private.is_blocked_pair(auth.uid(), user_id))
  );
-- Taking your own photo down is always allowed (any status).
drop policy if exists "course_photos: delete own" on public.course_photos;
create policy "course_photos: delete own" on public.course_photos
  for delete using (auth.uid() = user_id);

revoke all on public.course_photos from anon, authenticated;
grant select, delete on public.course_photos to authenticated;
-- No INSERT: submit_course_photo() is the only door (it forces pending, checks
-- the storage object and counts against the daily cap — none of which a WITH
-- CHECK can express). No UPDATE: moderation is the service role's.

-- Rolling-24h ledger for the photo cap. Separate from course_photos so that
-- deleting your own photos does not refund the cap.
create table if not exists private.photo_attempts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  attempted_at timestamptz not null default now()
);
create index if not exists photo_attempts_user_idx on private.photo_attempts (user_id, attempted_at);
alter table private.photo_attempts enable row level security;
revoke all on private.photo_attempts from public, anon, authenticated, service_role;

-- hole_views.photo_id was created without its FK (course_photos did not exist).
-- CASCADE: deleting a photo removes the view built from it.
alter table public.hole_views drop constraint if exists hole_views_photo_id_fkey;
alter table public.hole_views
  add constraint hole_views_photo_id_fkey
  foreign key (photo_id) references public.course_photos (id) on delete cascade;

-- --------------------------------------------------------- write-path guard
-- Plain (invoker) trigger: auth.uid() and the role claim describe the REAL
-- caller even when reached through a DEFINER RPC.
create or replace function public.course_photos_guard()
returns trigger language plpgsql
set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- Server facts, on every path including the service key.
    new.status        := 'pending';
    new.public_url    := null;
    new.reject_reason := null;
    new.reviewed_at   := null;
    new.created_at    := now();
    return new;
  end if;

  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.place_id is distinct from old.place_id
     or new.storage_path is distinct from old.storage_path
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable_column';
  end if;

  if not private.is_service_role() then raise exception 'not_authorized'; end if;

  new.reject_reason := left(public.plain_text(new.reject_reason), 300);
  if new.status is distinct from old.status then
    new.reviewed_at := case when new.status = 'pending' then null else now() end;
  end if;
  return new;
end $$;

drop trigger if exists course_photos_guarded on public.course_photos;
create trigger course_photos_guarded
  before insert or update on public.course_photos
  for each row execute function public.course_photos_guard();

-- =============================================================== hole_ratings
create table if not exists public.hole_ratings (
  user_id uuid not null references public.profiles (id) on delete cascade,
  hole_id uuid not null references public.holes (id) on delete cascade,
  rating smallint not null check (rating between 0 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, hole_id)
);

create index if not exists hole_ratings_hole_idx on public.hole_ratings (hole_id);

alter table public.hole_ratings enable row level security;

drop policy if exists "hole_ratings: crud own" on public.hole_ratings;
create policy "hole_ratings: crud own" on public.hole_ratings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

revoke all on public.hole_ratings from anon, authenticated;
grant select, insert, update, delete on public.hole_ratings to authenticated;

create or replace function public.hole_ratings_guard()
returns trigger language plpgsql
set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.updated_at := now();
  else
    if new.user_id is distinct from old.user_id or new.hole_id is distinct from old.hole_id then
      raise exception 'immutable_column';
    end if;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists hole_ratings_guarded on public.hole_ratings;
create trigger hole_ratings_guarded
  before insert or update on public.hole_ratings
  for each row execute function public.hole_ratings_guard();

-- ---------------------------------------------------------- hole_rating_stats
-- Same k-anonymity floor and whole-step rounding as place_rating_stats
-- (20260808000001, see the honest statement there): below 3 raters the fact is
-- absent, and avg is bucketed to whole 0-20 steps.
create or replace view public.hole_rating_stats
with (security_invoker = false) as
  select
    hole_id,
    round(avg(rating))::numeric as avg_rating,
    count(*)::int as rating_count
  from public.hole_ratings
  group by hole_id
  having count(*) >= 3;

revoke all on public.hole_rating_stats from anon, authenticated;
grant select on public.hole_rating_stats to anon, authenticated;

-- ============================================================= reward_events
create table if not exists public.reward_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('photo_approved', 'condition_report', 'hole_rating')),
  points int not null check (points > 0),
  ref_id uuid,
  created_at timestamptz not null default now(),
  constraint reward_events_once unique (user_id, kind, ref_id)
);

create index if not exists reward_events_user_idx on public.reward_events (user_id, kind, created_at);

alter table public.reward_events enable row level security;
drop policy if exists "reward_events: read own" on public.reward_events;
create policy "reward_events: read own" on public.reward_events
  for select using (auth.uid() = user_id);

revoke all on public.reward_events from anon, authenticated;
grant select on public.reward_events to authenticated;

-- Internal: grant a reward if the user is under the rolling-24h cap for that
-- kind (null cap = uncapped). ON CONFLICT on the once-constraint makes repeats
-- free no-ops. Not callable by clients (private + execute revoked).
create or replace function private.grant_reward(p_user uuid, p_kind text, p_points int,
                                                p_ref uuid, p_daily_cap int)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if p_daily_cap is not null and (
       select count(*) from public.reward_events r
       where r.user_id = p_user and r.kind = p_kind
         and r.created_at > now() - interval '24 hours'
     ) >= p_daily_cap then
    return;
  end if;
  insert into public.reward_events (user_id, kind, points, ref_id)
  values (p_user, p_kind, p_points, p_ref)
  on conflict on constraint reward_events_once do nothing;
end $$;

revoke all on function private.grant_reward(uuid, text, int, uuid, int)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------- reward triggers
-- photo approved: +25, uncapped (a human approved each one).
-- Also maintains hole_views for tee photos, both ways: approval adds/reactivates
-- the view, any later status change away from approved deactivates it.
create or replace function public.course_photos_on_review()
returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    if new.kind = 'tee_view' and new.hole_id is not null and new.public_url is not null then
      if exists (select 1 from public.hole_views v where v.photo_id = new.id) then
        update public.hole_views v
           set active = true, asset_url = new.public_url
         where v.photo_id = new.id;
      else
        insert into public.hole_views (place_id, hole_id, kind, source, asset_url, photo_id)
        values (new.place_id, new.hole_id, 'tee_ahead', 'photo', new.public_url, new.id);
      end if;
    end if;
    perform private.grant_reward(new.user_id, 'photo_approved', 25, new.id, null);
  elsif old.status = 'approved' and new.status is distinct from 'approved' then
    update public.hole_views v set active = false where v.photo_id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists course_photos_reviewed on public.course_photos;
create trigger course_photos_reviewed
  after update of status on public.course_photos
  for each row execute function public.course_photos_on_review();

-- hole rating: +1, max 18 per rolling 24h, once per hole ever.
create or replace function public.hole_ratings_reward()
returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  perform private.grant_reward(new.user_id, 'hole_rating', 1, new.hole_id, 18);
  return new;
end $$;

drop trigger if exists hole_ratings_rewarded on public.hole_ratings;
create trigger hole_ratings_rewarded
  after insert on public.hole_ratings
  for each row execute function public.hole_ratings_reward();

-- condition report: +5, max 4 per rolling 24h. AFTER INSERT only: the refresh
-- path in report_condition() is ON CONFLICT DO UPDATE, which fires UPDATE
-- triggers, so refreshing your own report does not pay again.
create or replace function public.condition_reports_reward()
returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  perform private.grant_reward(new.user_id, 'condition_report', 5, new.id, 4);
  return new;
end $$;

drop trigger if exists condition_reports_rewarded on public.condition_reports;
create trigger condition_reports_rewarded
  after insert on public.condition_reports
  for each row execute function public.condition_reports_reward();

-- ================================================================ my_rewards
-- {points, level, nextLevelAt, recent:[{kind, points, created_at} x<=5]}
-- Levels are 1-based: 1 at 0 points, 2 at 50, 3 at 150, 4 at 400, 5 at 1000.
-- nextLevelAt is null at the top level.
create or replace function public.my_rewards()
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_points int;
  v_levels int[] := array[0, 50, 150, 400, 1000];
  v_level  int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select coalesce(sum(r.points), 0)::int into v_points
    from public.reward_events r where r.user_id = auth.uid();
  select count(*)::int into v_level from unnest(v_levels) t where t <= v_points;
  return jsonb_build_object(
    'points', v_points,
    'level', v_level,
    'nextLevelAt', case when v_level < array_length(v_levels, 1) then v_levels[v_level + 1] end,
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('kind', x.kind, 'points', x.points,
                                          'created_at', x.created_at)
                       order by x.created_at desc, x.id)
      from (
        select r.id, r.kind, r.points, r.ref_id, r.created_at
        from public.reward_events r
        where r.user_id = auth.uid()
        order by r.created_at desc, r.id
        limit 5
      ) x
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.my_rewards() from public, anon;
grant execute on function public.my_rewards() to authenticated;

-- ======================================================= submit_course_photo
create or replace function public.submit_course_photo(place uuid, hole uuid, kind text,
                                                      heading_deg real, storage_path text)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare
  v_kind    text := lower(btrim(coalesce(kind, '')));
  v_heading real := heading_deg;
  v_path    text := btrim(coalesce(storage_path, ''));
  v_recent  int;
  v_id      uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if private.caller_content_suspended() then raise exception 'content_suspended'; end if;

  if v_kind not in ('tee_view', 'general') then raise exception 'invalid_kind'; end if;

  if not exists (select 1 from public.places p where p.id = place) then
    raise exception 'not_found';
  end if;

  -- A tee photo must name its hole (that is what makes it a hole view); any
  -- named hole must belong to the named course.
  if v_kind = 'tee_view' and hole is null then raise exception 'invalid_hole'; end if;
  if hole is not null and not exists (
       select 1 from public.holes h where h.id = hole and h.place_id = place) then
    raise exception 'invalid_hole';
  end if;

  if v_heading is not null then
    if v_heading = 'NaN'::real or v_heading in ('Infinity'::real, '-Infinity'::real) then
      raise exception 'invalid_heading';
    end if;
    v_heading := v_heading - 360 * floor(v_heading / 360);
    if v_heading >= 360 then v_heading := 0; end if;
  end if;

  -- Only the caller's own folder, only the shape the app writes. The storage
  -- policy already refused uploads anywhere else; this refuses to point a row
  -- at someone else's object.
  if v_path !~ ('^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$') then
    raise exception 'invalid_path';
  end if;
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'course-photos' and o.name = v_path) then
    raise exception 'not_uploaded';
  end if;

  -- 20 per rolling 24h. Count BEFORE recording, so the 20th succeeds and the
  -- 21st raises. Pruned on the way in, like report_attempts.
  delete from private.photo_attempts a
   where a.user_id = auth.uid() and a.attempted_at < now() - interval '24 hours';
  select count(*) into v_recent from private.photo_attempts a where a.user_id = auth.uid();
  if v_recent >= 20 then raise exception 'too_many_photos'; end if;

  if exists (select 1 from public.course_photos c where c.storage_path = v_path) then
    raise exception 'duplicate_photo';
  end if;

  insert into private.photo_attempts (user_id) values (auth.uid());

  insert into public.course_photos (place_id, hole_id, user_id, storage_path, kind, heading_deg)
  values (place, hole, auth.uid(), v_path, v_kind, v_heading)
  returning id into v_id;
  -- status/public_url/reviewed_at are forced by course_photos_guard.
  return v_id;
end $$;

revoke all on function public.submit_course_photo(uuid, uuid, text, real, text) from public, anon;
grant execute on function public.submit_course_photo(uuid, uuid, text, real, text) to authenticated;

-- ============================================================ storage bucket
-- Private bucket; only moderate-photo (service role) reads it. 10 MB JPEGs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('course-photos', 'course-photos', false, 10485760, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "course-photos: insert own folder" on storage.objects;
create policy "course-photos: insert own folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'course-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
-- Deliberately NO select/update/delete policy: an uploader cannot overwrite an
-- object after submitting it (which would swap the image under a pending — or
-- approved — row), and nobody lists the bucket from a client.

-- ========================================================= best_hole_views
-- Now that course_photos exists: photo rows are eligible only while their photo
-- is approved and the author is not on either side of a block with the reader.
create or replace view public.best_hole_views
with (security_invoker = false) as
  select distinct on (v.place_id, v.hole_id, v.kind)
    v.id, v.place_id, v.hole_id, v.kind, v.source, v.asset_url, v.photo_id, v.model,
    v.created_at
  from public.hole_views v
  left join public.course_photos ph on ph.id = v.photo_id
  where v.active
    and (
      v.source <> 'photo'
      or (
        ph.status = 'approved'
        and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = auth.uid() and b.blocked_id = ph.user_id)
             or (b.blocked_id = auth.uid() and b.blocker_id = ph.user_id)
        )
      )
    )
  order by v.place_id, v.hole_id, v.kind,
           case v.source when 'photo' then 0 when 'drone' then 1 else 2 end,
           v.created_at desc, v.id;
-- The view exposes no author, so a signed-out reader seeing a photo view is not
-- an attribution leak; anon keeps SELECT (granted in 20261201000002).

-- ============================================================== course_holes
-- Ordered array of the course's holes for the course page / hole strip.
create or replace function public.course_holes(place uuid)
returns jsonb language sql stable security definer
set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', h.id,
      'number', h.number,
      'par', h.par,
      'handicap', h.handicap,
      'lengthYds', h.length_yds,
      'lengthSource', h.length_source,
      'elevChangeFt', case when h.tee_elev_m is not null and h.green_elev_m is not null
                           then round(((h.tee_elev_m - h.green_elev_m) * 3.28084)::numeric)::int end,
      'tee', case when h.tee is not null then jsonb_build_object(
                'lat', st_y(h.tee::geometry), 'lng', st_x(h.tee::geometry)) end,
      'green', case when h.green is not null then jsonb_build_object(
                'lat', st_y(h.green::geometry), 'lng', st_x(h.green::geometry)) end,
      'tees', coalesce((
        select jsonb_agg(jsonb_build_object('name', t.name, 'color', t.color, 'yards', t.yards)
                         order by t.yards desc nulls last, t.name)
        from public.hole_tees t where t.hole_id = h.id
      ), '[]'::jsonb),
      'rating', (
        select jsonb_build_object('avg', s.avg_rating, 'count', s.rating_count)
        from public.hole_rating_stats s where s.hole_id = h.id
      )
    ) order by h.number), '[]'::jsonb)
  from public.holes h
  where h.place_id = course_holes.place
$$;

revoke all on function public.course_holes(uuid) from public;
grant execute on function public.course_holes(uuid) to anon, authenticated, service_role;

-- ============================================================ report_content
-- Widen the target whitelist by 'photo'. Same drop-and-add as 20260828000002:
-- the new predicate is a strict superset, so validation cannot fail.
alter table public.content_reports
  drop constraint if exists content_reports_target_type_check;
alter table public.content_reports
  add constraint content_reports_target_type_check
  check (target_type in ('trip', 'condition_report', 'profile', 'photo'));

-- REPLACES the 20260828000002 version (the latest). Signature byte-for-byte
-- identical, so this is a true replacement and not a second overload. Every
-- guard is carried over in the same order: not_signed_in, the rolling 1-hour
-- cap of 20 over report_attempts, the type whitelist, own_profile, plain_text
-- sanitising of the reason, the existence probe, and the one-per-target upsert.
-- The ONLY change is the 'photo' type with its existence probe against
-- course_photos. Reporting your own photo stays allowed (same as own trips and
-- condition reports: a "please take this down" channel). Not gated on
-- visibility or blocks, for the reason in 20260828000002: a block must never be
-- a way to make yourself unreportable.
create or replace function public.report_content(target_type text, target_id uuid, reason text)
returns void language plpgsql security definer
set search_path = public, private, pg_temp as $$
declare
  v_type   text := lower(btrim(coalesce(target_type, '')));
  v_target uuid := target_id;
  v_reason text;
  v_exists boolean;
  recent   int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;

  delete from public.report_attempts
    where user_id = auth.uid() and attempted_at < now() - interval '1 hour';
  select count(*) into recent from public.report_attempts where user_id = auth.uid();
  if recent >= 20 then raise exception 'too_many_reports'; end if;
  insert into public.report_attempts (user_id) values (auth.uid());

  if v_type not in ('trip', 'condition_report', 'profile', 'photo') then
    raise exception 'invalid_target';
  end if;

  if v_type = 'profile' and v_target = auth.uid() then raise exception 'own_profile'; end if;

  v_reason := left(coalesce(public.plain_text(reason), ''), 500);

  if v_type = 'trip' then
    select exists (select 1 from public.trip_plans where id = v_target) into v_exists;
  elsif v_type = 'condition_report' then
    select exists (select 1 from public.condition_reports where id = v_target) into v_exists;
  elsif v_type = 'photo' then
    select exists (select 1 from public.course_photos where id = v_target) into v_exists;
  else
    select exists (select 1 from public.profiles where id = v_target) into v_exists;
  end if;
  if not v_exists then raise exception 'not_found'; end if;

  insert into public.content_reports (reporter_id, target_type, target_id, reason)
  values (auth.uid(), v_type, v_target, nullif(v_reason, ''))
  on conflict on constraint content_reports_one_per_target do nothing;
end $$;

-- The moderator queue must resolve a photo target to something reviewable:
-- author, kind, and where the image is (public URL once approved, else the
-- private storage path the moderator opens with the service key). Rebuilt from
-- the 20260828000002 definition, changing nothing for the other three types
-- (the new ph join is NULL for them, so every coalesce and the target_deleted
-- conjunct evaluate exactly as before). DROP + CREATE to keep
-- security_invoker = false; the revoke after it is mandatory.
drop view if exists public.admin_open_content_reports;
create view public.admin_open_content_reports
with (security_invoker = false) as
  select
    r.id,
    r.created_at,
    r.target_type,
    r.target_id,
    r.reason,
    r.reporter_id,
    rp.handle as reporter_handle,
    coalesce(t.user_id, c.user_id, pr.id, ph.user_id) as author_id,
    coalesce(ap.handle, cp.handle, pr.handle, php.handle) as author_handle,
    case r.target_type
      when 'trip' then coalesce(t.publish_title, t.title)
      when 'condition_report' then c.kind
      when 'profile' then pr.handle
      when 'photo' then ph.kind || ' photo (' || ph.status || ')'
    end as content_title,
    case r.target_type
      when 'trip' then coalesce(t.publish_summary, t.itinerary ->> 'summary')
      when 'condition_report' then c.note
      when 'profile' then pr.display_name
      when 'photo' then coalesce(ph.public_url, 'storage://course-photos/' || ph.storage_path)
    end as content_body,
    (t.id is null and c.id is null and pr.id is null and ph.id is null) as target_deleted
  from public.content_reports r
  left join public.profiles rp on rp.id = r.reporter_id
  left join public.trip_plans t
    on r.target_type = 'trip' and t.id = r.target_id
  left join public.condition_reports c
    on r.target_type = 'condition_report' and c.id = r.target_id
  left join public.profiles pr
    on r.target_type = 'profile' and pr.id = r.target_id
  left join public.course_photos ph
    on r.target_type = 'photo' and ph.id = r.target_id
  left join public.profiles ap on ap.id = t.user_id
  left join public.profiles cp on cp.id = c.user_id
  left join public.profiles php on php.id = ph.user_id
  where r.resolved_at is null
  order by r.created_at;

revoke all on public.admin_open_content_reports from anon, authenticated;

-- Photo takedown runbook (service key):
--   update public.course_photos set status = 'rejected', reject_reason = '<why>'
--    where id = '<target id>';   -- deactivates its hole view via the trigger
--   then delete r2 ugc/<id>.jpg (immutable cache: also purge the CDN URL).

commit;
