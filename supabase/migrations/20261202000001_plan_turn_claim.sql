-- ============================================================================
-- ATOMIC PLAN-TURN CLAIM (Trip Planner fair-use caps).
--
-- THE HOLE. plan-trip used to COUNT plan_turns over PostgREST and then, in a
-- second request, INSERT the receipt. N parallel requests from one account all
-- read the same count before any receipt existed, so all N passed: a free user
-- got N trial plans instead of 1, and a Pro user could blow through the monthly
-- caps in one burst. Every one of those turns is a paid model call.
--
-- THE FIX. claim_plan_turn() does count-and-insert in ONE transaction under a
-- per-user transaction-scoped advisory lock, so concurrent claims for the same
-- account serialise: the second waits for the first to commit, then counts the
-- first's receipt. It returns the new receipt id, or NULL when the user is
-- already at the cap (nothing is written). The edge function maps NULL to the
-- same 402 upgrade_required / 429 monthly_limit / 429 refinement_limit it
-- already returns from its fast pre-check.
--
-- Callers: service role ONLY (the plan-trip edge function). plan_turns itself
-- stays as 20260828000003 left it: RLS on, no policies, every client privilege
-- revoked. This function is SECURITY DEFINER only so it does not depend on the
-- caller's table grants; EXECUTE is revoked from public/anon/authenticated, so a
-- client cannot mint (or probe) receipts for anyone.
--
-- Windows: p_since NULL = lifetime (free tier); otherwise created_at >= p_since
-- (Pro monthly). p_trip is stored as trip_id (refine knows its trip; create
-- links it afterwards, exactly as before).
--
-- NEW error codes (raised, never expected from a correct caller):
-- invalid_kind | invalid_cap.
-- ============================================================================

begin;

create or replace function public.claim_plan_turn(
  p_user  uuid,
  p_kind  text,
  p_since timestamptz,
  p_cap   int,
  p_trip  uuid default null
)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_used int;
  v_id   uuid;
begin
  if p_user is null then raise exception 'not_signed_in'; end if;
  if p_kind is null or p_kind not in ('create', 'refine') then
    raise exception 'invalid_kind';
  end if;
  if p_cap is null or p_cap < 0 then raise exception 'invalid_cap'; end if;

  -- Serialise every claim for this user until this transaction ends. Two-key
  -- form so the namespace cannot collide with other advisory locks.
  perform pg_advisory_xact_lock(hashtext('plan_turns'), hashtext(p_user::text));

  select count(*)::int into v_used
    from public.plan_turns
   where user_id = p_user
     and kind = p_kind
     and (p_since is null or created_at >= p_since);

  if v_used >= p_cap then
    return null;  -- over cap: nothing written
  end if;

  insert into public.plan_turns (user_id, trip_id, kind)
  values (p_user, p_trip, p_kind)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.claim_plan_turn(uuid, text, timestamptz, int, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_plan_turn(uuid, text, timestamptz, int, uuid)
  to service_role;

commit;
