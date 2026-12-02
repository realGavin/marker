-- ============================================================================
-- V2 §4.7 / §4.8 — BOOKING CHANNELS (outbound links only) and SEARCH & DECIDE.
--
-- booking_channels: public read; ETL writes detected rows (service role);
-- course managers upsert/delete their own course's rows through two RPCs. We
-- never take a booking or a payment — a channel is a URL.
--
-- golfer_preferences: owner-only. Location is never stored; rank_courses()
-- takes it per call.
--
-- rank_courses(): deterministic SQL scoring, no AI. Organic rows come first,
-- ordered by score; then AT MOST ONE featured row (an active pro subscription
-- with the 'featured' feature), flagged is_featured = true and appended AFTER
-- the organic rows so that a client that ignored the flag would still not
-- promote it. The featured row may duplicate an organic row: removing a paying
-- course from the organic list would itself be a paid reordering. Organic rows
-- never consult subscriptions at all.
--
-- NEW error codes: not_manager | invalid_channel | invalid_url.
-- ============================================================================

begin;

-- ========================================================== booking_channels
create table if not exists public.booking_channels (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  channel text not null check (channel in ('golfnow', 'supreme_golf', 'teeitup', 'foreup',
                                           'chronogolf', 'lightspeed', 'ezlinks', 'course_site')),
  url text not null check (char_length(url) <= 500 and url ~ '^https://'),
  source text not null check (source in ('detected', 'manager', 'partner')),
  detected_at timestamptz,
  constraint booking_channels_one_per_channel unique (place_id, channel)
);

alter table public.booking_channels enable row level security;
drop policy if exists "booking_channels: public read" on public.booking_channels;
create policy "booking_channels: public read" on public.booking_channels for select using (true);

revoke all on public.booking_channels from anon, authenticated;
grant select on public.booking_channels to anon, authenticated;

create or replace function public.set_booking_channel(place uuid, channel text, url text)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare
  v_channel text := lower(btrim(coalesce(channel, '')));
  v_url     text := btrim(coalesce(url, ''));
  v_id      uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if not private.is_course_manager(place) then raise exception 'not_manager'; end if;
  if v_channel not in ('golfnow', 'supreme_golf', 'teeitup', 'foreup', 'chronogolf',
                       'lightspeed', 'ezlinks', 'course_site') then
    raise exception 'invalid_channel';
  end if;
  -- https only, no whitespace or markup characters, bounded.
  if v_url !~ '^https://[^\s<>"'']+$' or char_length(v_url) > 500 then
    raise exception 'invalid_url';
  end if;

  insert into public.booking_channels as b (place_id, channel, url, source, detected_at)
  values (place, v_channel, v_url, 'manager', now())
  on conflict on constraint booking_channels_one_per_channel do update
    set url = excluded.url, source = 'manager', detected_at = now()
  returning b.id into v_id;
  return v_id;
end $$;

create or replace function public.remove_booking_channel(place uuid, channel text)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_channel text := lower(btrim(coalesce(channel, '')));
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if not private.is_course_manager(place) then raise exception 'not_manager'; end if;
  delete from public.booking_channels b where b.place_id = place and b.channel = v_channel;
end $$;

revoke all on function public.set_booking_channel(uuid, text, text) from public, anon;
revoke all on function public.remove_booking_channel(uuid, text) from public, anon;
grant execute on function public.set_booking_channel(uuid, text, text) to authenticated;
grant execute on function public.remove_booking_channel(uuid, text) to authenticated;

-- ======================================================== golfer_preferences
create table if not exists public.golfer_preferences (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  styles text[] not null default '{}'
    check (styles <@ array['parkland', 'desert', 'links', 'coastal', 'mountain']),
  difficulty text check (difficulty in ('easy', 'moderate', 'hard')),
  price_bands text[] not null default '{}'
    check (price_bands <@ array['$', '$$', '$$$', '$$$$']),
  max_drive_min int check (max_drive_min between 10 and 240),
  walkable boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.golfer_preferences enable row level security;
drop policy if exists "golfer_preferences: crud own" on public.golfer_preferences;
create policy "golfer_preferences: crud own" on public.golfer_preferences
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop trigger if exists golfer_preferences_updated on public.golfer_preferences;
create trigger golfer_preferences_updated before update on public.golfer_preferences
  for each row execute function public.set_updated_at();

revoke all on public.golfer_preferences from anon, authenticated;
grant select, insert, update, delete on public.golfer_preferences to authenticated;

-- ============================================================== rank_courses
-- Candidates: golf courses inside the est. drive radius. Drive estimate (§4.8):
--   minutes = 4 + km_great_circle * 1.25 / 72 * 60
-- so the radius for max_drive_min M is (M - 4) * 72 / 60 / 1.25 km.
-- Inputs are clamped, never rejected: max_drive_min to [10, 240] (default 60),
-- lim to [1, 50]; an out-of-range lat/lng returns no rows.
--
-- Score (higher is better), every term deterministic:
--   proximity       0..2   2 * (1 - drive / max_drive)
--   style_match     +3     dna.style in styles
--   difficulty      +2     dna.difficulty = difficulty
--   price           +2 / -1  band in price_bands / known band not in them
--                          (band = attrs.greenFeeBand, else crowd place_price_stats)
--   walkable        +1.5 / -1  dna.walkability >= 60 / < 40 (only if asked)
--   greens          +1 / -1  latest greenness in 21 days green / brown
--   conditions      +1     >= 2 'good' reporters outnumbering 'poor' (14-day window)
--                   -1.5   course is in place_condition_flags
--   rating          0..1 + 1   avg/20, +1 when avg >= 16 (8/10), place_rating_stats
--   want list       +1     caller has it as 'want' in place_logs
--   aeration        -0.5   aeration notice active or starting within 14 days,
--                          or a community 'aeration' condition summary
-- Ties: drive time, then name, then id.
create or replace function public.rank_courses(lat float8, lng float8, max_drive_min int,
                                               styles text[], difficulty text,
                                               price_bands text[], walkable bool,
                                               lim int default 20)
returns table (place_id uuid, slug text, name text, city text, region text, score real,
               drive_min_est int, reasons text[], is_featured bool)
language sql stable security definer
set search_path = public, extensions, pg_temp as $$
  with prm as (
    select
      st_setsrid(st_makepoint(rank_courses.lng, rank_courses.lat), 4326)::geography as pt,
      least(greatest(coalesce(rank_courses.max_drive_min, 60), 10), 240) as max_min,
      coalesce(rank_courses.styles, '{}'::text[]) as want_styles,
      lower(nullif(btrim(rank_courses.difficulty), '')) as want_diff,
      coalesce(rank_courses.price_bands, '{}'::text[]) as want_bands,
      coalesce(rank_courses.walkable, false) as want_walk,
      least(greatest(coalesce(rank_courses.lim, 20), 1), 50) as max_rows
    where rank_courses.lat between -90 and 90 and rank_courses.lng between -180 and 180
  ),
  cand as (
    select p.id, p.slug, p.name, p.city, p.region,
           p.attrs -> 'dna' as dna,
           coalesce(nullif(p.attrs ->> 'greenFeeBand', ''), ps.band) as band,
           round(4 + (st_distance(p.location, prm.pt) / 1000.0) * 1.25 / 72 * 60)::int as drive
    from prm
    join public.places p
      on p.niche_id = 'golf'
     and st_dwithin(p.location, prm.pt, (prm.max_min - 4) * 72.0 / 60.0 / 1.25 * 1000)
    left join public.place_price_stats ps on ps.place_id = p.id
  ),
  sig as (
    select
      c.*,
      prm.max_min,
      prm.max_rows,
      coalesce((c.dna ->> 'style') = any (prm.want_styles), false) as m_style,
      coalesce(prm.want_diff is not null and (c.dna ->> 'difficulty') = prm.want_diff, false) as m_diff,
      case when cardinality(prm.want_bands) = 0 or c.band is null then null
           else c.band = any (prm.want_bands) end as m_price,
      case when prm.want_walk and jsonb_typeof(c.dna -> 'walkability') = 'number'
           then (c.dna ->> 'walkability')::numeric end as walk,
      (select g.status from public.course_greenness g
        where g.place_id = c.id and g.observed_on >= current_date - 21
        order by g.observed_on desc limit 1) as greens,
      coalesce((select sum(s.good_count) >= 2 and sum(s.good_count) > sum(s.poor_count)
                  from public.condition_summary s where s.place_id = c.id), false) as cond_good,
      exists (select 1 from public.place_condition_flags f where f.place_id = c.id) as cond_poor,
      rs.avg as rating_avg,
      exists (select 1 from public.place_logs l
               where l.user_id = auth.uid() and l.place_id = c.id and l.status = 'want') as on_want,
      (exists (select 1 from public.course_notices n
                where n.place_id = c.id and n.kind = 'aeration'
                  and n.starts_on <= current_date + 14
                  and (n.ends_on is null or n.ends_on >= current_date))
       or exists (select 1 from public.condition_summary s
                   where s.place_id = c.id and s.kind = 'aeration')) as aeration
    from cand c
    cross join prm
    left join public.place_rating_stats rs on rs.place_id = c.id
    where c.drive <= prm.max_min
  ),
  scored as (
    select
      s.*,
      (
        2.0 * greatest(0, 1 - s.drive::numeric / s.max_min)
        + case when s.m_style then 3 else 0 end
        + case when s.m_diff then 2 else 0 end
        + case when s.m_price then 2 when not s.m_price then -1 else 0 end
        + case when s.walk >= 60 then 1.5 when s.walk < 40 then -1 else 0 end
        + case s.greens when 'green' then 1 when 'brown' then -1 else 0 end
        + case when s.cond_good and not s.cond_poor then 1 else 0 end
        + case when s.cond_poor then -1.5 else 0 end
        + coalesce(s.rating_avg / 20.0, 0) + case when s.rating_avg >= 16 then 1 else 0 end
        + case when s.on_want then 1 else 0 end
        + case when s.aeration then -0.5 else 0 end
      )::real as score,
      array_remove(array[
        case when s.m_style then 'style_match' end,
        case when s.m_diff then 'difficulty_match' end,
        case when s.m_price then 'price_match' end,
        case when s.walk >= 60 then 'walkable' end,
        case when s.drive <= least(30, s.max_min / 2) then 'close' end,
        case s.greens when 'green' then 'greens_green' when 'brown' then 'greens_brown' end,
        case when s.cond_good and not s.cond_poor then 'recent_good_conditions' end,
        case when s.cond_poor then 'recent_poor_conditions' end,
        case when s.rating_avg >= 16 then 'highly_rated' end,
        case when s.aeration then 'aeration_soon' end,
        case when s.on_want then 'on_want_list' end
      ], null) as reasons
    from sig s
  ),
  organic as (
    select x.*, row_number() over (order by x.score desc, x.drive, x.name, x.id) as rn
    from scored x
  ),
  featured as (
    select x.*
    from scored x
    where private.course_has_feature(x.id, 'featured')
    order by x.score desc, x.drive, x.name, x.id
    limit 1
  ),
  final_rows as (
    select o.id, o.slug, o.name, o.city, o.region, o.score, o.drive, o.reasons,
           false as is_featured, o.rn as ord
    from organic o
    where o.rn <= o.max_rows
    union all
    select f.id, f.slug, f.name, f.city, f.region, f.score, f.drive, f.reasons,
           true, 1000000
    from featured f
  )
  select o.id, o.slug, o.name, o.city, o.region, o.score, o.drive, o.reasons, o.is_featured
  from final_rows o
  order by o.ord
$$;

revoke all on function public.rank_courses(float8, float8, int, text[], text, text[], bool, int) from public;
grant execute on function public.rank_courses(float8, float8, int, text[], text, text[], bool, int)
  to anon, authenticated, service_role;

commit;
