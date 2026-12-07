alter table public.trip_plans
  add column shortlisted text[] not null default '{}',
  add column locked_courses uuid[] not null default '{}',
  add column completed boolean not null default false,
  add check (cardinality(shortlisted) <= 100 and cardinality(locked_courses) <= 112);

grant update (shortlisted, locked_courses, completed), insert (locked_courses) on public.trip_plans to authenticated;

-- Runs after both the sanitizer and the existing conversation/version guard.
create function public.check_trip_workspace() returns trigger language plpgsql
set search_path = public, pg_temp as $$
declare
  course uuid;
begin
  if tg_op = 'INSERT' or new.shortlisted is distinct from old.shortlisted then
    if exists (select 1 from unnest(new.shortlisted) s where not exists
      (select 1 from places p where p.slug = s and p.niche_id = 'golf')) then
      raise exception 'Unknown shortlisted course';
    end if;
  end if;
  foreach course in array new.locked_courses loop
    if not exists (select 1 from jsonb_array_elements(new.itinerary->'days') d,
      lateral jsonb_array_elements(d->'places') p where p->>'id' = course::text) then
      raise exception 'Unlock the course before removing it';
    end if;
  end loop;
  if tg_op = 'UPDATE' and new.version = old.version and
    (new.shortlisted, new.locked_courses, new.completed) is distinct from
    (old.shortlisted, old.locked_courses, old.completed) then
    new.version := old.version + 1;
  end if;
  return new;
end $$;
create trigger trip_workspace_guard before insert or update on public.trip_plans
for each row execute function public.check_trip_workspace();
