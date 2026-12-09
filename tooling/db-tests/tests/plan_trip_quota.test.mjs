// plan-trip quota gates, exercised in Node with a Deno shim, a mocked fetch and
// a stub Anthropic SDK (resolved via a module hook, since `npm:` specifiers do
// not resolve in Node). Checks that the free refine cap is account-wide (not
// per trip) and that every capped claim goes through rpc/claim_plan_turn and
// refuses -- without calling the model -- when the RPC says the user is at the
// cap. The SQL side of claim_plan_turn is covered in hardening.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { REPO } from '../harness.mjs';

const STUB = 'export default class Anthropic { constructor() { this.messages = { create: async (body) => {'
  + ' globalThis.__modelCalls = (globalThis.__modelCalls ?? 0) + 1; globalThis.__candidateBlock = body.system[1].text; throw new Error("stub model"); } }; } }';
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('npm:@anthropic-ai/sdk')) {
      return { url: 'data:text/javascript,' + encodeURIComponent(STUB), shortCircuit: true };
    }
    return next(spec, ctx);
  },
});

const env = new Map([
  ['SUPABASE_URL', 'https://proj.supabase.test'],
  ['SUPABASE_SERVICE_ROLE_KEY', 'service-key'],
  ['ANTHROPIC_API_KEY', 'test'],
]);
let handler;
globalThis.Deno = { env: { get: (k) => env.get(k) }, serve: (h) => { handler = h; } };

let calls = [];
let route = () => new Response('[]');
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const call = { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined };
  calls.push(call);
  return route(call);
};
await import(join(REPO, 'supabase', 'functions', 'plan-trip', 'index.ts'));

const USER = 'aaaaaaaa-0000-4000-8000-000000000001';
const TRIP = 'bbbbbbbb-0000-4000-8000-000000000002';
const PLACE = 'cccccccc-0000-4000-8000-000000000003';
const ROW = { id: PLACE, slug: 'real', name: 'Real GC', city: 'Testville', region: 'CA', attrs: { holes: 18 },
  description: null, lat: 37.7, lng: -122.4 };

const monthStart = () => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
};

/** Route the common reads; `over` lets each test answer the rest. */
function routes({ tier = 'free', refineCount = 0, createCount = 0, claim = null, refinementsUsed = 0 }) {
  return (c) => {
    const u = c.url;
    if (u.endsWith('/auth/v1/user')) return Response.json({ id: USER });
    if (u.includes('/rest/v1/entitlements')) return Response.json([{ tier, expires_at: null }]);
    if (u.includes('/rest/v1/plan_turns') && c.method === 'GET') {
      return Response.json([{ count: u.includes('kind=eq.refine') ? refineCount : createCount }]);
    }
    if (u.includes('/rest/v1/trip_plans') && c.method === 'GET') {
      return Response.json([{ id: TRIP, user_id: USER, refinements_used: refinementsUsed, revisions: [], version: 3,
        candidate_ids: [PLACE],
        brief: { region: 'Testville', days: 1, center: { lat: 37.7, lng: -122.4 }, coords: [[37.7, -122.4]], v: 2 },
        itinerary: { summary: '', days: [{ day: 1, note: '', places: [ROW] }] } }]);
    }
    if (u.includes('/rest/v1/trip_plans') && c.method === 'PATCH') return Response.json([{ version: 4 }]);
    if (u.includes('/rest/v1/places?id=in.')) return Response.json([ROW]);
    if (u.includes('/rest/v1/rpc/state_centroid')) return Response.json([{ lat: 37.7, lng: -122.4 }]);
    if (u.includes('/rest/v1/rpc/places_near')) return Response.json([ROW]);
    if (u.endsWith('/rest/v1/rpc/claim_plan_turn')) return Response.json(claim);
    return Response.json([]);
  };
}

const post = (body) => handler(new Request('https://fn/plan-trip', { method: 'POST',
  headers: { authorization: 'Bearer user-jwt' }, body: JSON.stringify(body) }));
const refineBody = { mode: 'refine', tripId: TRIP, instruction: 'swap day 1' };
const createBody = { mode: 'create', input: { region: 'CA', days: 1 } };
const claims = () => calls.filter((c) => c.url.endsWith('/rpc/claim_plan_turn'));

test('free refine: one refine over the whole account, even on a fresh trip', async () => {
  globalThis.__modelCalls = 0;
  calls = [];
  route = routes({ refineCount: 1, refinementsUsed: 0 });
  const res = await post(refineBody);
  assert.equal(res.status, 402);
  assert.deepEqual(await res.json(), { error: 'upgrade_required' });
  const count = calls.find((c) => c.url.includes('/rest/v1/plan_turns') && c.url.includes('kind=eq.refine'));
  assert.ok(count, 'counted refine turns from the ledger');
  assert.ok(!count.url.includes('created_at'), 'free refine count is lifetime (no window)');
  assert.equal(claims().length, 0);
  assert.ok(!calls.some((c) => c.method === 'PATCH'), 'no trip write');
  assert.equal(globalThis.__modelCalls, 0);
});

test('free refine: atomic claim at the cap -> 402 and no model call', async () => {
  globalThis.__modelCalls = 0;
  calls = [];
  route = routes({ refineCount: 0, claim: null });
  const res = await post(refineBody);
  assert.equal(res.status, 402);
  assert.deepEqual(claims().map((c) => c.body),
    [{ p_user: USER, p_kind: 'refine', p_since: null, p_cap: 1, p_trip: TRIP }]);
  assert.equal(globalThis.__modelCalls, 0);
});

test('pro refine: atomic claim at the monthly cap -> 429 refinement_limit', async () => {
  globalThis.__modelCalls = 0;
  calls = [];
  route = routes({ tier: 'pro', refineCount: 5, refinementsUsed: 2, claim: null });
  const res = await post(refineBody);
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: 'refinement_limit' });
  assert.deepEqual(claims().map((c) => c.body),
    [{ p_user: USER, p_kind: 'refine', p_since: monthStart(), p_cap: 60, p_trip: TRIP }]);
  assert.equal(globalThis.__modelCalls, 0);
});

test('pro refine: a successful claim reaches the model', async () => {
  globalThis.__modelCalls = 0;
  calls = [];
  route = routes({ tier: 'pro', claim: 'dddddddd-0000-4000-8000-000000000004' });
  const res = await post(refineBody);
  assert.equal(claims().length, 1);
  assert.ok(globalThis.__modelCalls >= 1, `model called after claim (status ${res.status})`);
});

test('create: free and pro claims are atomic; null -> 402 / 429 monthly_limit, no model call', async () => {
  globalThis.__modelCalls = 0;
  calls = [];
  route = routes({ createCount: 0, claim: null });
  let res = await post(createBody);
  assert.equal(res.status, 402);
  assert.deepEqual(claims().map((c) => c.body),
    [{ p_user: USER, p_kind: 'create', p_since: null, p_cap: 1, p_trip: null }]);

  calls = [];
  route = routes({ tier: 'pro', createCount: 3, claim: null });
  res = await post(createBody);
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: 'monthly_limit' });
  assert.deepEqual(claims().map((c) => c.body),
    [{ p_user: USER, p_kind: 'create', p_since: monthStart(), p_cap: 20, p_trip: null }]);
  assert.equal(globalThis.__modelCalls, 0);
});

test('a failing claim RPC is a 503 quota_unavailable, never an unmetered turn', async () => {
  globalThis.__modelCalls = 0;
  calls = [];
  const base = routes({ createCount: 0 });
  route = (c) => (c.url.endsWith('/rpc/claim_plan_turn') ? new Response('boom', { status: 500 }) : base(c));
  const res = await post(createBody);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'quota_unavailable' });
  assert.equal(globalThis.__modelCalls, 0);
});

test('qualified cities query the selected state and send its coordinates to candidate retrieval', async () => {
  for (const [region, state, lat, lng] of [
    ['Portland, ME', 'ME', 43.66, -70.26],
    ['Portland, Oregon', 'OR', 45.52, -122.68],
  ]) {
    calls = [];
    const base = routes({});
    route = (call) => {
      const url = new URL(call.url);
      if (url.pathname === '/rest/v1/places') {
        assert.equal(url.searchParams.get('city'), 'ilike.Portland');
        assert.equal(url.searchParams.get('region'), `eq.${state}`);
        return Response.json({
          features: [{ properties: { region: state }, geometry: { coordinates: [lng, lat] } }],
        });
      }
      if (url.pathname === '/rest/v1/rpc/places_near') return Response.json([]);
      return base(call);
    };
    await post({ mode: 'create', input: { region, days: 1 } });
    const nearby = calls.find((call) => call.url.includes('/rpc/places_near'));
    assert.ok(nearby, region);
    const params = new URL(nearby.url).searchParams;
    assert.equal(Number(params.get('center_lat')), lat);
    assert.equal(Number(params.get('center_lng')), lng);
    assert.equal(claims().length, 0);
  }
});

test('an unsupported qualified location never falls back to a same-name city or claims a turn', async () => {
  for (const region of ['Portland, HI', 'Portland, UK', 'St Andrews, Scotland', '%, CA']) {
    calls = [];
    const res = await postWithEmptyGeography(region);
    assert.equal(res.status, 422, region);
    assert.deepEqual(await res.json(), { error: 'region_not_found' });
    assert.equal(claims().length, 0);
    assert.ok(!calls.some((call) => call.url.includes('places_near')));
  }
});

function postWithEmptyGeography(region) {
  route = routes({});
  return post({ mode: 'create', input: { region, days: 1 } });
}

test('visitor candidates exclude verified private courses by default and carry verified booking rules', async () => {
  const publicCourse = { ...ROW, slug: 'riverside-golf-course-me' };
  const privateCourse = { ...ROW, id: 'cccccccc-0000-4000-8000-000000000004',
    slug: 'portland-country-club-me', attrs: { access: 'public' } };
  const resort = { ...ROW, id: 'cccccccc-0000-4000-8000-000000000005', slug: 'pebble-beach-golf-course-ca' };
  const anotherPrivate = { ...ROW, id: 'cccccccc-0000-4000-8000-000000000006',
    slug: 'an-unreviewed-private-course', attrs: { access: 'private' } };
  const miniature = { ...ROW, id: 'cccccccc-0000-4000-8000-000000000007',
    slug: 'mount-atlanticus-miniature-golf-sc', name: 'Mount Atlanticus Miniature Golf', attrs: { access: 'public' } };
  const closed = { ...ROW, id: 'cccccccc-0000-4000-8000-000000000008',
    slug: 'river-oaks-golf-plantation-sc', name: 'River Oaks Golf Plantation', attrs: { access: 'public' } };
  const base = routes({ tier: 'pro', claim: 'dddddddd-0000-4000-8000-000000000004' });
  route = (call) => call.url.includes('/rest/v1/rpc/places_near')
    ? Response.json([privateCourse, resort, publicCourse, anotherPrivate, miniature, closed]) : base(call);
  const candidatesFor = async (golfers, styles = []) => {
    globalThis.__candidateBlock = undefined;
    await post({ mode: 'create', input: { region: 'CA', days: 1, golfers, styles } });
    assert.ok(globalThis.__candidateBlock);
    return JSON.parse(globalThis.__candidateBlock.split('\n')[1]);
  };
  const solo = await candidatesFor(1);
  assert.deepEqual(solo, await candidatesFor(4));
  assert.deepEqual(solo.map((course) => [course.id, course.access]),
    [[publicCourse.id, 'public'], [resort.id, 'resort']]);
  assert.match(solo[1].booking_rules, /resort-stay rules/);
  const privatePlan = await candidatesFor(4, ['private']);
  assert.ok(privatePlan.some((course) => course.id === privateCourse.id && course.access === 'private'));
  assert.ok(!privatePlan.some((course) => course.id === miniature.id || course.id === closed.id));
});
