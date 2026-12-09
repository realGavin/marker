// rank_courses: sensible deterministic ordering on seeded data, reasons, and the
// single labelled featured row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tx, seedUsers, seedPlace, seedSubscription } from '../harness.mjs';

const ORIGIN = { lat: 37.7, lng: -122.4 };
// ~1 km of latitude
const KM = 1 / 111.2;

const dna = (o) => ({ dna: { method: 'dna-v1', ...o } });

async function seedField(t) {
  const p = {};
  // A: perfect fit (links, moderate, $$, walkable), 10 km away
  p.fit = await seedPlace(t, { name: 'Fit Links', lat: ORIGIN.lat + 10 * KM,
    attrs: { ...dna({ style: 'links', difficulty: 'moderate', walkability: 80 }), greenFeeBand: '$$' } });
  // B: same fit but 60 km away
  p.farFit = await seedPlace(t, { name: 'Far Fit Links', lat: ORIGIN.lat + 60 * KM,
    attrs: { ...dna({ style: 'links', difficulty: 'moderate', walkability: 80 }), greenFeeBand: '$$' } });
  // C: very close but nothing matches (desert, hard, $$$$, not walkable)
  p.closeMiss = await seedPlace(t, { name: 'Close Miss', lat: ORIGIN.lat + 2 * KM,
    attrs: { ...dna({ style: 'desert', difficulty: 'hard', walkability: 20 }), greenFeeBand: '$$$$' } });
  // D: way out of range (300 km)
  p.outside = await seedPlace(t, { name: 'Outside', lat: ORIGIN.lat + 300 * KM,
    attrs: dna({ style: 'links', difficulty: 'moderate', walkability: 80 }) });
  // E: matches but poor conditions + brown greens, 12 km
  p.poor = await seedPlace(t, { name: 'Poor Shape Links', lat: ORIGIN.lat + 12 * KM,
    attrs: { ...dna({ style: 'links', difficulty: 'moderate', walkability: 80 }), greenFeeBand: '$$' } });
  // F: modest match, highly rated, 20 km — and the one with the paid plan
  p.paid = await seedPlace(t, { name: 'Paid Parkland', lat: ORIGIN.lat + 20 * KM,
    attrs: dna({ style: 'parkland', difficulty: 'easy', walkability: 50 }) });
  return p;
}

const call = `select place_id, name, score, drive_min_est, reasons, is_featured
              from public.rank_courses($1, $2, 90, '{links}', 'moderate', '{$$}', true, $3)`;

test('rank_courses: deterministic, sensible ordering with reason codes', async () => {
  await tx(async (t) => {
    const users = await seedUsers(t, 1, 2, 3, 4);
    const p = await seedField(t);
    // poor: brown greens + 2 poor condition reports
    await t.asAdmin();
    await t.q(`insert into public.course_greenness (place_id, observed_on, ndvi, status)
               values ($1, current_date - 3, 0.2, 'brown'), ($2, current_date - 3, 0.7, 'green')`, [p.poor, p.fit]);
    for (const u of users.slice(0, 2)) {
      await t.as(u);
      await t.q(`select public.report_condition($1, 'greens', 'poor', 'bumpy')`, [p.poor]);
      await t.q(`select public.report_condition($1, 'greens', 'good', 'pure')`, [p.fit]);
    }
    // paid: highly rated by 3 golfers
    for (const u of users.slice(0, 3)) {
      await t.as(u);
      await t.q(`insert into public.place_logs (user_id, place_id, status, rating) values ($1, $2, 'visited', 18)`, [u, p.paid]);
    }
    // caller has farFit on the want list
    const me = users[3];
    await t.as(me);
    await t.q(`insert into public.place_logs (user_id, place_id, status) values ($1, $2, 'want')`, [me, p.farFit]);

    const rows = await t.q(call, [ORIGIN.lat, ORIGIN.lng, 20]);
    const names = rows.map((r) => r.name);
    assert.ok(!names.includes('Outside'), 'out-of-radius course excluded');
    assert.equal(names[0], 'Fit Links');
    assert.ok(names.indexOf('Far Fit Links') < names.indexOf('Close Miss'), 'fit beats mere proximity');
    assert.ok(names.indexOf('Fit Links') < names.indexOf('Poor Shape Links'), 'poor conditions demote');
    assert.ok(rows.every((r) => r.is_featured === false), 'no featured without a plan');

    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    assert.deepEqual(by['Fit Links'].reasons,
      ['style_match', 'difficulty_match', 'price_match', 'walkable', 'close', 'greens_green',
        'recent_good_conditions']);
    assert.ok(by['Poor Shape Links'].reasons.includes('greens_brown'));
    assert.ok(by['Poor Shape Links'].reasons.includes('recent_poor_conditions'));
    assert.ok(by['Far Fit Links'].reasons.includes('on_want_list'));
    assert.ok(by['Paid Parkland'].reasons.includes('highly_rated'));
    assert.ok(by['Close Miss'].reasons.includes('close'));
    // drive estimate formula: 4 + km * 1.25 / 72 * 60
    assert.equal(by['Fit Links'].drive_min_est, Math.round(4 + 10 * 1.25 / 72 * 60));

    // deterministic
    const again = await t.q(call, [ORIGIN.lat, ORIGIN.lng, 20]);
    assert.deepEqual(again, rows);
    // lim respected
    assert.equal((await t.q(call, [ORIGIN.lat, ORIGIN.lng, 2])).length, 2);
    // invalid location: no rows, no error
    assert.equal((await t.q(call, [123, ORIGIN.lng, 20])).length, 0);
    // anon can call; want list simply absent
    await t.asAnon();
    const anon = await t.q(call, [ORIGIN.lat, ORIGIN.lng, 20]);
    assert.ok(!anon.find((r) => r.name === 'Far Fit Links').reasons.includes('on_want_list'));
  });
});

test('rank_courses: aeration notice yields aeration_soon', async () => {
  await tx(async (t) => {
    const p = await seedField(t);
    await t.asAdmin();
    await t.q(`insert into public.course_notices (place_id, kind, title, starts_on, ends_on)
               values ($1, 'aeration', 'Aeration', current_date + 5, current_date + 7)`, [p.fit]);
    const rows = await t.q(call, [ORIGIN.lat, ORIGIN.lng, 20]);
    assert.ok(rows.find((r) => r.name === 'Fit Links').reasons.includes('aeration_soon'));
  });
});

test('rank_courses: at most one featured row, only for an active pro plan, appended after organic', async () => {
  await tx(async (t) => {
    const p = await seedField(t);
    const featured = async (lim = 20) => {
      const rows = await t.q(call, [ORIGIN.lat, ORIGIN.lng, lim]);
      return { rows, feat: rows.filter((r) => r.is_featured) };
    };

    await seedSubscription(t, p.paid, 'tour');
    assert.equal((await featured()).feat.length, 0, 'tour plan is not featured');
    await seedSubscription(t, p.paid, 'pro', { status: 'canceled' });
    assert.equal((await featured()).feat.length, 0, 'canceled pro is not featured');
    await seedSubscription(t, p.paid, 'pro', { days: -2 });
    assert.equal((await featured()).feat.length, 0, 'expired pro is not featured');
    await seedSubscription(t, p.outside, 'pro');
    assert.equal((await featured()).feat.length, 0, 'out-of-radius pro is not featured');

    await seedSubscription(t, p.paid, 'pro');
    await seedSubscription(t, p.closeMiss, 'pro');
    const { rows, feat } = await featured();
    assert.equal(feat.length, 1, 'exactly one featured row');
    assert.equal(rows[rows.length - 1].is_featured, true, 'featured row comes after all organic rows');

    // organic order is identical to the order with no subscriptions at all
    const organic = rows.filter((r) => !r.is_featured).map((r) => r.name);
    await t.asAdmin();
    await t.q(`delete from public.course_subscriptions`);
    const plain = (await t.q(call, [ORIGIN.lat, ORIGIN.lng, 20])).map((r) => r.name);
    assert.deepEqual(organic, plain, 'subscriptions never change organic ordering');

    // featured still offered when lim cuts the organic list short
    await seedSubscription(t, p.paid, 'pro');
    const small = await featured(1);
    assert.equal(small.rows.length, 2);
    assert.equal(small.feat[0].name, 'Paid Parkland');
  });
});

test('rank_courses: "Any" filters (240 min, null difficulty, empty arrays) rank every course in range', async () => {
  await tx(async (t) => {
    const p = await seedField(t);
    const rows = await t.q(`select name, reasons, is_featured
                            from public.rank_courses($1, $2, 240, '{}', null, '{}', false, 50)`,
      [ORIGIN.lat, ORIGIN.lng]);
    const names = rows.map((r) => r.name).sort();
    // 300 km is beyond the 240-min radius (~285 km); everything else is in
    assert.deepEqual(names, ['Close Miss', 'Far Fit Links', 'Fit Links', 'Paid Parkland', 'Poor Shape Links']);
    assert.equal(rows[0].name, 'Close Miss', 'with no preferences, proximity decides');
    for (const r of rows) {
      for (const code of ['style_match', 'difficulty_match', 'price_match', 'walkable']) {
        assert.ok(!r.reasons.includes(code), `${r.name} has ${code} with no filter`);
      }
    }
    // null arrays behave like empty arrays
    const nulls = await t.q(`select name from public.rank_courses($1, $2, null, null, null, null, null)`,
      [ORIGIN.lat, ORIGIN.lng]);
    assert.ok(nulls.length >= 3);
    void p;
  });
});
