-- ============================================================================
-- V2 §4.1 / §4.2 — HOLES and HOLE VIEWS.
--
-- Catalogue tables (holes, hole_tees, tee_sets): public read, written only by
-- the service role (etl load-v2). hole_views: NOT readable by clients at all;
-- they read best_hole_views, which picks one view per (place, hole, kind) and
-- applies the photo-author block filter.
--
-- course_holes() lives in 20261201000003 because it embeds hole_rating_stats.
-- hole_views.photo_id gets its foreign key in 20261201000003 too, where
-- course_photos is created.
--
-- PostGIS-using functions pin search_path to `public, extensions, pg_temp`
-- rather than '': PostGIS may live in either schema depending on how the
-- project was provisioned (20260724000001 creates it without a schema clause),
-- and its functions/operators cannot be schema-qualified portably. Every one of
-- OUR objects is still schema-qualified, and pg_temp is pinned last.
-- ============================================================================

begin;

-- ===================================================================== holes
create table if not exists public.holes (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  number smallint not null check (number between 1 and 36),
  par smallint check (par between 3 and 6),
  handicap smallint check (handicap between 1 and 36),
  length_yds int check (length_yds between 1 and 1000),
  length_source text check (length_source in ('osm_dist', 'geometry', 'scorecard', 'manager')),
  tee geography (point, 4326),
  green geography (point, 4326),
  path geography (linestring, 4326),
  tee_elev_m real,
  green_elev_m real,
  source text not null default 'osm',
  source_ref text,
  updated_at timestamptz not null default now(),
  unique (place_id, number)
);

create index if not exists holes_tee_idx on public.holes using gist (tee);

alter table public.holes enable row level security;
drop policy if exists "holes: public read" on public.holes;
create policy "holes: public read" on public.holes for select using (true);

drop trigger if exists holes_updated on public.holes;
create trigger holes_updated before update on public.holes
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------- hole_tees
create table if not exists public.hole_tees (
  id uuid primary key default gen_random_uuid(),
  hole_id uuid not null references public.holes (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text check (char_length(color) <= 20),
  yards int check (yards between 1 and 1000),
  position geography (point, 4326),
  source text not null default 'osm',
  unique (hole_id, name)
);

create index if not exists hole_tees_position_idx on public.hole_tees using gist (position);

alter table public.hole_tees enable row level security;
drop policy if exists "hole_tees: public read" on public.hole_tees;
create policy "hole_tees: public read" on public.hole_tees for select using (true);

-- ------------------------------------------------------------------ tee_sets
create table if not exists public.tee_sets (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text check (char_length(color) <= 20),
  total_yds int check (total_yds between 1 and 10000),
  rating numeric(4, 1),
  slope smallint check (slope between 55 and 155),
  source text not null default 'osm',
  unique (place_id, name)
);

alter table public.tee_sets enable row level security;
drop policy if exists "tee_sets: public read" on public.tee_sets;
create policy "tee_sets: public read" on public.tee_sets for select using (true);

-- Read-only to clients. RLS already denies writes (no write policy); the
-- revoke makes that a missing privilege rather than a policy miss.
revoke all on public.holes, public.hole_tees, public.tee_sets from anon, authenticated;
grant select on public.holes, public.hole_tees, public.tee_sets to anon, authenticated;

-- ================================================================ hole_views
create table if not exists public.hole_views (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  hole_id uuid references public.holes (id) on delete cascade,
  kind text not null check (kind in ('tee_ahead', 'tee_left', 'tee_right', 'overview')),
  source text not null check (source in ('ai_render', 'photo', 'drone')),
  asset_url text not null check (char_length(asset_url) <= 500),
  photo_id uuid,
  model text check (char_length(model) <= 120),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  -- null hole = the course overview, and only the overview.
  constraint hole_views_overview_has_no_hole check ((hole_id is null) = (kind = 'overview'))
);

create index if not exists hole_views_pick_idx
  on public.hole_views (place_id, hole_id, kind, created_at desc) where active;
create index if not exists hole_views_photo_idx
  on public.hole_views (photo_id) where photo_id is not null;

alter table public.hole_views enable row level security;
-- No policies and no grants: clients read best_hole_views only. Rows are
-- written by tooling/render (service role) and by the photo-approval trigger.
revoke all on public.hole_views from anon, authenticated;

-- ---------------------------------------------------------- best_hole_views
-- One row per (place_id, hole_id, kind): photo > drone > ai_render, newest
-- first. security_invoker = false because hole_views is revoked from clients.
--
-- Photo rows are only eligible while their course_photos row is still approved
-- (a takedown flips hole_views.active off too, this is the second layer) and
-- never across a block in either direction: a blocked author's photo falls back
-- to the drone still / AI render for that viewer. The block test is inlined as
-- NOT EXISTS over user_blocks for the reason given on published_trips
-- (20260808000001): an anti-join, not a per-row DEFINER call.
--
-- course_photos is created in the next migration, so the photo eligibility
-- test is attached there by REPLACING this view. Until then: no photo rows.
create or replace view public.best_hole_views
with (security_invoker = false) as
  select distinct on (v.place_id, v.hole_id, v.kind)
    v.id, v.place_id, v.hole_id, v.kind, v.source, v.asset_url, v.photo_id, v.model,
    v.created_at
  from public.hole_views v
  where v.active and v.source <> 'photo'
  order by v.place_id, v.hole_id, v.kind,
           case v.source when 'photo' then 0 when 'drone' then 1 else 2 end,
           v.created_at desc, v.id;

revoke all on public.best_hole_views from anon, authenticated;
grant select on public.best_hole_views to anon, authenticated;

-- ================================================================ holes_near
-- Tee boxes within radius_m of the caller, for the "you're on a tee — add a
-- photo?" prompt. NOT a rangefinder: it returns which hole you are standing on,
-- never a distance to the green. Authenticated only; radius clamped to
-- [1, 150] m; at most 5 rows. The caller's location is used for this query and
-- never stored.
create or replace function public.holes_near(lat float8, lng float8, radius_m int default 60)
returns table (hole_id uuid, place_id uuid, slug text, place_name text, number smallint,
               distance_m real)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp as $$
declare
  v_r  int := least(greatest(coalesce(radius_m, 60), 1), 150);
  v_pt geography;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if lat is null or lng is null or lat not between -90 and 90 or lng not between -180 and 180 then
    raise exception 'invalid_location';
  end if;
  v_pt := st_setsrid(st_makepoint(lng, lat), 4326)::geography;

  return query
    with cand as (
      select h.id as h_id, h.place_id as h_place, h.number as h_number,
             st_distance(h.tee, v_pt) as d
      from public.holes h
      where h.tee is not null and st_dwithin(h.tee, v_pt, v_r)
      union all
      select h.id, h.place_id, h.number, st_distance(t.position, v_pt)
      from public.hole_tees t
      join public.holes h on h.id = t.hole_id
      where t.position is not null and st_dwithin(t.position, v_pt, v_r)
    )
    select c.h_id, c.h_place, p.slug, p.name, c.h_number, min(c.d)::real
    from cand c
    join public.places p on p.id = c.h_place
    group by c.h_id, c.h_place, p.slug, p.name, c.h_number
    order by min(c.d), c.h_id
    limit 5;
end $$;

revoke all on function public.holes_near(float8, float8, int) from public, anon;
grant execute on function public.holes_near(float8, float8, int) to authenticated;

commit;
