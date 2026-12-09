-- ============================================================================
-- FREE-TIER LIST LIMIT, enforced server-side.
--
-- The app caps free accounts at FREE_LIST_LIMIT = 3 personal lists, but "lists:
-- insert own" (20260724000001) checks only ownership, so any client could POST
-- a fourth, fortieth, four-thousandth list. This BEFORE INSERT trigger makes the
-- paywall real.
--
-- Rules:
--   * owner_id IS NULL = curated/system list (written by ETL/editors): exempt.
--   * service role / migration session (private.is_service_role()): exempt.
--   * owner is Pro per public.entitlements (tier = 'pro' and not expired --
--     the same test plan-trip uses; that table is written only by the
--     RevenueCat webhook): unlimited.
--   * otherwise, if the owner already owns >= 3 lists: raise 'list_limit'.
-- A per-owner advisory lock serialises concurrent inserts so parallel POSTs
-- cannot all count 2 and all succeed.
--
-- Downgrade is not retroactive: a lapsed Pro user keeps every list they made;
-- they just cannot add another while at or over the limit.
--
-- NEW error code (SQLSTATE P0001, message exactly 'list_limit', hint
-- 'upgrade_required'). PostgREST returns it as HTTP 400 {code:"P0001",
-- message:"list_limit"}.
-- ============================================================================

begin;

create or replace function public.lists_enforce_free_limit()
returns trigger language plpgsql security definer
set search_path = public, private, pg_temp as $$
declare
  k_free_limit constant int := 3;  -- keep in sync with FREE_LIST_LIMIT in the app
  v_count int;
begin
  if new.owner_id is null or private.is_service_role() then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('lists'), hashtext(new.owner_id::text));

  if exists (
    select 1 from public.entitlements e
     where e.user_id = new.owner_id
       and e.tier = 'pro'
       and (e.expires_at is null or e.expires_at > now())
  ) then
    return new;
  end if;

  select count(*)::int into v_count from public.lists where owner_id = new.owner_id;
  if v_count >= k_free_limit then
    raise exception 'list_limit'
      using errcode = 'P0001',
            detail  = 'Free accounts can keep 3 lists.',
            hint    = 'upgrade_required';
  end if;
  return new;
end $$;

revoke all on function public.lists_enforce_free_limit() from public, anon, authenticated;

drop trigger if exists lists_free_limit on public.lists;
create trigger lists_free_limit
  before insert on public.lists
  for each row execute function public.lists_enforce_free_limit();

commit;
