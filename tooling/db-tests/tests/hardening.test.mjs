// 20261202 hardening: atomic plan-turn claims, server-side free list limit,
// trip itinerary sanitising (incl. adopt_trip), published_trips.my_vote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tx, seedUsers, seedPlace } from '../harness.mjs';

const FAKE = '99999999-9999-4999-8999-999999999999';

// ------------------------------------------------------------ claim_plan_turn
test('claim_plan_turn: counts + inserts under the cap, returns null at the cap', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    await t.asService();
    const claim = (u, kind, since, cap) =>
      t.val(`select public.claim_plan_turn($1, $2, $3, $4)`, [u, kind, since, cap]);

    // free lifetime create cap 1
    const first = await claim(a, 'create', null, 1);
    assert.match(first, /^[0-9a-f-]{36}$/);
    assert.equal(await claim(a, 'create', null, 1), null, 'second free create refused');
    // refine is a separate meter; free lifetime refine cap 1
    assert.ok(await claim(a, 'refine', null, 1));
    assert.equal(await claim(a, 'refine', null, 1), null);
    // other users are unaffected
    assert.ok(await claim(b, 'create', null, 1));
    // over-cap claims wrote nothing
    assert.equal(await t.val(`select count(*)::int from public.plan_turns where user_id = $1`, [a]), 2);

    // monthly window: an old receipt does not count against this month
    await t.asAdmin();
    await t.q(`insert into public.plan_turns (user_id, kind, created_at)
               values ($1, 'create', now() - interval '40 days')`, [b]);
    await t.asService();
    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    // b has 1 this month (above) + 1 old; cap 2 this month -> one more allowed
    assert.ok(await claim(b, 'create', since, 2));
    assert.equal(await claim(b, 'create', since, 2), null);
    // trip id is stored when given
    const trip = await t.val(`insert into public.trip_plans (user_id, request, itinerary)
                              values ($1, '{}', '{}') returning id`, [a]);
    const id = await t.val(`select public.claim_plan_turn($1, 'refine', null, 5, $2)`, [a, trip]);
    assert.equal(await t.val(`select trip_id from public.plan_turns where id = $1`, [id]), trip);

    await t.rejects(`select public.claim_plan_turn($1, 'bogus', null, 1)`, [a], 'invalid_kind');
    await t.rejects(`select public.claim_plan_turn($1, 'create', null, -1)`, [a], 'invalid_cap');
  });
});

test('claim_plan_turn: clients cannot execute it; plan_turns stays closed', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    await t.as(a);
    await t.rejects(`select public.claim_plan_turn($1, 'create', null, 100)`, [a], 'permission denied');
    await t.rejects(`insert into public.plan_turns (user_id, kind) values ($1, 'create')`, [a], 'permission denied');
    await t.asAnon();
    await t.rejects(`select public.claim_plan_turn($1, 'create', null, 100)`, [a], 'permission denied');
  });
});

// ------------------------------------------------------------ list limit
test('lists: free user 4th insert fails with list_limit; Pro unlimited; curated + service exempt', async () => {
  await tx(async (t) => {
    const [free, pro, lapsed] = await seedUsers(t, 1, 2, 3);
    await t.asAdmin();
    await t.q(`update public.entitlements set tier = 'pro', expires_at = now() + interval '30 days' where user_id = $1`, [pro]);
    await t.q(`update public.entitlements set tier = 'pro', expires_at = now() - interval '1 day' where user_id = $1`, [lapsed]);
    // curated lists (owner_id null) never count and are never limited
    for (let i = 0; i < 5; i++) {
      await t.q(`insert into public.lists (owner_id, slug, title) values (null, $1, 'Curated')`, [`cur-${i}`]);
    }

    const ins = `insert into public.lists (owner_id, title) values ($1, $2)`;
    await t.as(free);
    for (let i = 1; i <= 3; i++) await t.q(ins, [free, `L${i}`]);
    const err = await t.rejects(ins, [free, 'L4'], 'list_limit');
    assert.equal(err.code, 'P0001');
    assert.equal(err.message, 'list_limit');
    assert.equal(err.hint, 'upgrade_required');
    assert.equal(await t.val(`select count(*)::int from public.lists where owner_id = $1`, [free]), 3);
    // deleting one frees a slot
    await t.q(`delete from public.lists where owner_id = $1 and title = 'L1'`, [free]);
    await t.q(ins, [free, 'L4']);

    await t.as(pro);
    for (let i = 1; i <= 6; i++) await t.q(ins, [pro, `P${i}`]);
    assert.equal(await t.val(`select count(*)::int from public.lists where owner_id = $1`, [pro]), 6);

    await t.as(lapsed);
    for (let i = 1; i <= 3; i++) await t.q(ins, [lapsed, `X${i}`]);
    await t.rejects(ins, [lapsed, 'X4'], 'list_limit');

    // service role (e.g. a support tool) bypasses
    await t.asService();
    await t.q(ins, [free, 'support-made']);
    assert.equal(await t.val(`select count(*)::int from public.lists where owner_id = $1`, [free]), 4);
  });
});

// ------------------------------------------------------------ itineraries
async function setupTrip(t) {
  const [owner, member, adopter] = await seedUsers(t, 1, 2, 3);
  const p1 = await seedPlace(t, { slug: 'real-one', name: 'Real One', city: 'Pinehurst' });
  const p2 = await seedPlace(t, { slug: 'real-two', name: 'Real Two', city: 'Southern Pines' });
  return { owner, member, adopter, p1, p2 };
}

test('itinerary: owner insert drops fake stops, fixes forged names, strips keys, caps text', async () => {
  await tx(async (t) => {
    const { owner, p1, p2 } = await setupTrip(t);
    const itin = {
      summary: 'S'.repeat(5000) + '\u0007',
      injected: { evil: true },
      days: [
        {
          day: 1,
          note: 'Bell\u0007 and <b>bold</b> ‮evil',
          extra: 'x',
          places: [
            { id: FAKE, slug: 'augusta', name: 'Augusta National', city: 'Augusta', region: 'GA', why: 'Invented' },
            { id: p1, slug: 'forged', name: 'Augusta National (honest)', city: 'Nowhere', region: 'ZZ',
              why: 'W'.repeat(1000), nextHopKm: 12, price: '$5', rating: 99 },
            { id: p2, name: 'x', nextHopKm: 999999 },
            { id: 'not-a-uuid', name: 'Nope' },
            'garbage',
          ],
        },
        ...Array.from({ length: 20 }, (_, i) => ({
          day: i + 2, note: 'n', places: Array.from({ length: 12 }, () => ({ id: p1 })),
        })),
      ],
    };
    await t.as(owner);
    const id = await t.val(
      `insert into public.trip_plans (user_id, request, itinerary, title) values ($1, '{}', $2, 'T') returning id`,
      [owner, JSON.stringify(itin)]);
    const out = await t.val(`select itinerary from public.trip_plans where id = $1`, [id]);

    assert.deepEqual(Object.keys(out).sort(), ['days', 'summary']);
    assert.equal(out.summary.length, 1000);
    assert.ok(!/[\u0000-\u001f]/.test(out.summary));
    assert.equal(out.days.length, 14, 'capped at 14 days');
    const d1 = out.days[0];
    assert.deepEqual(Object.keys(d1).sort(), ['day', 'note', 'places']);
    assert.equal(d1.note, 'Bell and bold evil');
    assert.equal(d1.places.length, 2, 'fake id, malformed id and non-object stops dropped');
    assert.deepEqual(d1.places[0], {
      id: p1, slug: 'real-one', name: 'Real One', city: 'Pinehurst', region: 'CA',
      why: 'W'.repeat(280), nextHopKm: 12,
    });
    assert.deepEqual(d1.places[1], { id: p2, slug: 'real-two', name: 'Real Two', city: 'Southern Pines', region: 'CA' },
      'out-of-range nextHopKm dropped');
    for (const d of out.days.slice(1)) assert.equal(d.places.length, 8, 'capped at 8 stops/day');
    assert.ok(JSON.stringify(out).length < 70000);

    // non-object itinerary becomes an empty plan
    await t.q(`update public.trip_plans set itinerary = '"hello"'::jsonb where id = $1`, [id]);
    assert.deepEqual(await t.val(`select itinerary from public.trip_plans where id = $1`, [id]),
      { summary: '', days: [] });
  });
});

test('itinerary: member update with a forged name / fake stop is re-grounded', async () => {
  await tx(async (t) => {
    const { owner, member, p1 } = await setupTrip(t);
    await t.as(owner);
    const trip = await t.one(
      `insert into public.trip_plans (user_id, request, itinerary) values ($1, '{}', $2) returning id, invite_code`,
      [owner, JSON.stringify({ summary: 'ok', days: [{ day: 1, note: '', places: [{ id: p1 }] }] })]);
    await t.as(member);
    await t.q(`select public.join_trip($1)`, [trip.invite_code]);
    await t.q(`update public.trip_plans set itinerary = $2 where id = $1`, [trip.id, JSON.stringify({
      summary: 'Members only',
      days: [{ day: 1, note: 'hi', seasonNote: 'Open\u0001 all year',
        places: [{ id: p1, name: 'Pebble Beach', slug: 'pebble-beach' }, { id: FAKE, name: 'Fake Links' }] }],
    })]);
    const out = await t.val(`select itinerary from public.trip_plans where id = $1`, [trip.id]);
    assert.deepEqual(out, {
      summary: 'Members only',
      days: [{ day: 1, note: 'hi', seasonNote: 'Open all year',
        places: [{ id: p1, slug: 'real-one', name: 'Real One', city: 'Pinehurst', region: 'CA' }] }],
    });
  });
});

test('itinerary: service-role writes (plan-trip) are not rewritten', async () => {
  await tx(async (t) => {
    const { owner, p1 } = await setupTrip(t);
    const itin = { summary: 'server', days: [{ day: 1, note: '', places: [
      { id: p1, slug: 'real-one', name: 'Server Name', city: 'Pinehurst', region: 'CA', why: 'w', nextHopKm: 3 }] }] };
    await t.asService();
    const id = await t.val(
      `insert into public.trip_plans (user_id, request, itinerary) values ($1, '{}', $2) returning id`,
      [owner, JSON.stringify(itin)]);
    await t.q(`update public.trip_plans set refinements_used = 1 where id = $1`, [id]);
    assert.deepEqual(await t.val(`select itinerary from public.trip_plans where id = $1`, [id]), itin);
  });
});

test('itinerary: adopt_trip output is sanitised even when the source is not', async () => {
  await tx(async (t) => {
    const { owner, adopter, p1 } = await setupTrip(t);
    // A legacy published trip carrying forged stops (written before this migration;
    // simulated with a privileged write that bypasses the trigger).
    await t.asAdmin();
    const src = await t.val(
      `insert into public.trip_plans (user_id, request, itinerary, title, published_at, publish_title)
       values ($1, '{}', $2, 'Src', now(), 'Src') returning id`,
      [owner, JSON.stringify({ summary: 'Legit\u0007', bonus: 1, days: [{ day: 1, note: 'n', places: [
        { id: p1, name: 'Forged Name', why: 'Y'.repeat(900) }, { id: FAKE, name: 'Made Up GC' }] }] })]);
    await t.as(adopter);
    const copy = await t.val(`select public.adopt_trip($1)`, [src]);
    const out = await t.val(`select itinerary from public.trip_plans where id = $1`, [copy]);
    assert.deepEqual(out, {
      summary: 'Legit',
      days: [{ day: 1, note: 'n', places: [
        { id: p1, slug: 'real-one', name: 'Real One', city: 'Pinehurst', region: 'CA', why: 'Y'.repeat(280) }] }],
    });
  });
});

test('itinerary: publishing a legacy private trip sanitises it', async () => {
  await tx(async (t) => {
    const { owner, p1 } = await setupTrip(t);
    await t.asAdmin();
    const id = await t.val(
      `insert into public.trip_plans (user_id, request, itinerary) values ($1, '{}', $2) returning id`,
      [owner, JSON.stringify({ summary: 's', days: [{ day: 1, note: '', places: [{ id: FAKE, name: 'Fake' }, { id: p1, name: 'Forged' }] }] })]);
    await t.as(owner);
    await t.q(`select public.publish_trip($1, 'Mine', 'sum')`, [id]);
    const out = await t.val(`select itinerary from public.published_trips where id = $1`, [id]);
    assert.deepEqual(out.days[0].places.map((p) => p.name), ['Real One']);
  });
});

// ------------------------------------------------------------ my_vote
test('published_trips.my_vote reflects only the caller\'s own vote', async () => {
  await tx(async (t) => {
    const [author, voter, other] = await seedUsers(t, 1, 2, 3);
    await t.as(author);
    const id = await t.val(
      `insert into public.trip_plans (user_id, request, itinerary) values ($1, '{}', '{}') returning id`, [author]);
    await t.q(`select public.publish_trip($1, 'Trip', null)`, [id]);
    await t.as(voter);
    assert.equal(await t.val(`select my_vote from public.published_trips where id = $1`, [id]), false);
    await t.q(`select public.vote_trip($1)`, [id]);
    assert.deepEqual(await t.one(`select my_vote, votes from public.published_trips where id = $1`, [id]),
      { my_vote: true, votes: 1 });
    await t.as(other);
    assert.deepEqual(await t.one(`select my_vote, votes from public.published_trips where id = $1`, [id]),
      { my_vote: false, votes: 1 });
    await t.as(author);
    assert.equal(await t.val(`select my_vote from public.published_trips where id = $1`, [id]), false);
    await t.as(voter);
    await t.q(`select public.unvote_trip($1)`, [id]);
    assert.equal(await t.val(`select my_vote from public.published_trips where id = $1`, [id]), false);
    await t.asAnon();
    await t.rejects(`select my_vote from public.published_trips`, [], 'permission denied');
  });
});
