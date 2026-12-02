-- ============================================================================
-- V2 §4.5 / §4.6 — CONDITIONS (greenness, course notices) and AI SUMMARIES.
--
-- course_greenness and course_summaries are catalogue tables written by ETL
-- (service role) and read by everyone. course_notices is the first table a
-- course MANAGER writes: allowed only while the course holds the paid
-- condition_feed feature (pro plan, active, unexpired).
--
-- place_logs.note_public is the opt-in that lets a round note feed the
-- per-course AI summary. Default false; nothing already written becomes public.
-- ============================================================================

begin;

-- ========================================================== course_greenness
create table if not exists public.course_greenness (
  place_id uuid not null references public.places (id) on delete cascade,
  observed_on date not null,
  ndvi real check (ndvi between -1 and 1),
  status text not null check (status in ('green', 'brown', 'dormant')),
  cloud_pct real check (cloud_pct between 0 and 100),
  source text not null default 'sentinel-2-l2a',
  primary key (place_id, observed_on)
);

alter table public.course_greenness enable row level security;
drop policy if exists "course_greenness: public read" on public.course_greenness;
create policy "course_greenness: public read" on public.course_greenness for select using (true);

revoke all on public.course_greenness from anon, authenticated;
grant select on public.course_greenness to anon, authenticated;

-- weeks clamped to [1, 104].
create or replace function public.course_greenness_trend(place uuid, weeks int default 26)
returns table (observed_on date, ndvi real, status text)
language sql stable security definer
set search_path = '' as $$
  select g.observed_on, g.ndvi, g.status
  from public.course_greenness g
  where g.place_id = course_greenness_trend.place
    and g.observed_on >= current_date - 7 * least(greatest(coalesce(weeks, 26), 1), 104)
  order by g.observed_on
$$;

revoke all on function public.course_greenness_trend(uuid, int) from public;
grant execute on function public.course_greenness_trend(uuid, int) to anon, authenticated, service_role;

-- ============================================================ course_notices
create table if not exists public.course_notices (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  kind text not null check (kind in ('aeration', 'maintenance', 'closure', 'event', 'conditions')),
  title text not null check (char_length(title) between 1 and 80),
  body text check (char_length(body) <= 1000),
  starts_on date not null default current_date,
  ends_on date,
  -- SET NULL: a notice is the course's statement, not the staffer's; it
  -- outlives the account that typed it.
  author_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint course_notices_dates check (ends_on is null or ends_on >= starts_on)
);

create index if not exists course_notices_place_idx on public.course_notices (place_id, starts_on);

alter table public.course_notices enable row level security;

-- Public: current and recent notices (ended no more than a day ago). Managers
-- additionally see their own course's history.
drop policy if exists "course_notices: public read current" on public.course_notices;
create policy "course_notices: public read current" on public.course_notices
  for select using (
    ends_on is null or ends_on >= current_date - 1
    or private.is_course_manager(place_id)
  );

drop policy if exists "course_notices: managers insert" on public.course_notices;
create policy "course_notices: managers insert" on public.course_notices
  for insert with check (
    private.is_course_manager(place_id)
    and private.course_has_feature(place_id, 'condition_feed')
  );

drop policy if exists "course_notices: managers update" on public.course_notices;
create policy "course_notices: managers update" on public.course_notices
  for update using (
    private.is_course_manager(place_id)
    and private.course_has_feature(place_id, 'condition_feed')
  ) with check (
    private.is_course_manager(place_id)
    and private.course_has_feature(place_id, 'condition_feed')
  );

drop policy if exists "course_notices: managers delete" on public.course_notices;
create policy "course_notices: managers delete" on public.course_notices
  for delete using (
    private.is_course_manager(place_id)
    and private.course_has_feature(place_id, 'condition_feed')
  );

revoke all on public.course_notices from anon, authenticated;
grant select on public.course_notices to anon, authenticated;
grant insert (place_id, kind, title, body, starts_on, ends_on) on public.course_notices to authenticated;
grant update (kind, title, body, starts_on, ends_on) on public.course_notices to authenticated;
grant delete on public.course_notices to authenticated;

-- Sanitise and stamp on every path. Title/body reach every golfer's screen.
create or replace function public.course_notices_sanitize()
returns trigger language plpgsql
set search_path = '' as $$
begin
  new.title := public.plain_text(new.title);
  if new.title is null or char_length(new.title) > 80 then raise exception 'invalid_title'; end if;
  new.body := public.plain_text(new.body);
  if char_length(new.body) > 1000 then raise exception 'body_too_long'; end if;

  if tg_op = 'INSERT' then
    new.created_at := now();
    new.author_id := case when private.is_service_role() then new.author_id else auth.uid() end;
  else
    if new.place_id is distinct from old.place_id then raise exception 'immutable_column'; end if;
    new.created_at := old.created_at;
    new.author_id := old.author_id;
  end if;
  return new;
end $$;

drop trigger if exists course_notices_sanitized on public.course_notices;
create trigger course_notices_sanitized
  before insert or update on public.course_notices
  for each row execute function public.course_notices_sanitize();

-- ============================================================= place_logs
-- Opt-in to let THIS note feed the course's AI summary. The note stays
-- unreadable to other users through every client path (place_logs keeps its
-- owner-only policy); only the service-role summarize job reads it.
alter table public.place_logs
  add column if not exists note_public boolean not null default false;

-- ========================================================= course_summaries
-- Shape check for aspects: only the four known keys; each null or
-- {text <= 160 chars, tone in positive|mixed|negative}.
create or replace function private.valid_summary_aspects(a jsonb)
returns boolean language sql immutable
set search_path = '' as $$
  select jsonb_typeof(a) = 'object'
     and not exists (
       select 1 from jsonb_each(a) e
       where e.key not in ('views', 'vibe', 'crowds', 'pace')
          or not (
            jsonb_typeof(e.value) = 'null'
            or (
              jsonb_typeof(e.value) = 'object'
              and jsonb_typeof(e.value -> 'text') = 'string'
              and char_length(e.value ->> 'text') <= 160
              and (e.value ->> 'tone') in ('positive', 'mixed', 'negative')
            )
          )
     )
$$;

create or replace function private.summary_source_total(c jsonb)
returns int language sql immutable
set search_path = '' as $$
  select case when jsonb_typeof(c) = 'object' then
    coalesce(case when jsonb_typeof(c -> 'notes') = 'number' then (c ->> 'notes')::numeric end, 0)::int
    + coalesce(case when jsonb_typeof(c -> 'conditions') = 'number' then (c ->> 'conditions')::numeric end, 0)::int
    + coalesce(case when jsonb_typeof(c -> 'photos') = 'number' then (c ->> 'photos')::numeric end, 0)::int
  else 0 end
$$;

create table if not exists public.course_summaries (
  place_id uuid primary key references public.places (id) on delete cascade,
  summary text not null check (char_length(summary) between 1 and 600),
  aspects jsonb not null default '{}'::jsonb check (private.valid_summary_aspects(aspects)),
  source_counts jsonb not null default '{}'::jsonb
    -- §4.6: minimum 5 public sources per course; below that, no summary row.
    check (private.summary_source_total(source_counts) >= 5),
  model text check (char_length(model) <= 120),
  generated_at timestamptz not null default now()
);

alter table public.course_summaries enable row level security;
drop policy if exists "course_summaries: public read" on public.course_summaries;
create policy "course_summaries: public read" on public.course_summaries for select using (true);

revoke all on public.course_summaries from anon, authenticated;
grant select on public.course_summaries to anon, authenticated;

commit;
