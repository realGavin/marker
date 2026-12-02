// Hole ratings (RLS, k=3 stats), reward caps, my_rewards, course_holes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tx, seedUsers, seedPlace, seedHoles } from '../harness.mjs';

test('hole_ratings: crud own only; others cannot read or write my rows', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    const [h1] = await seedHoles(t, place, 1);
    await t.as(a);
    await t.q(`insert into public.hole_ratings (user_id, hole_id, rating) values ($1, $2, 14)`, [a, h1]);
    await t.q(`update public.hole_ratings set rating = 16 where hole_id = $1`, [h1]);
    assert.equal(await t.val(`select rating from public.hole_ratings`), 16);
    await t.as(b);
    assert.equal(await t.val(`select count(*)::int from public.hole_ratings`), 0);
    await t.rejects(`insert into public.hole_ratings (user_id, hole_id, rating) values ($1, $2, 1)`,
      [a, h1], 'row-level security');
    const upd = await t.q(`update public.hole_ratings set rating = 0 where user_id = $1 returning 1`, [a]);
    assert.equal(upd.length, 0);
    await t.as(a);
    assert.equal(await t.val(`select rating from public.hole_ratings`), 16);
    await t.rejects(`insert into public.hole_ratings (user_id, hole_id, rating) values ($1, $2, 21)`,
      [a, h1], /check constraint|duplicate key/);
    await t.asAnon();
    await t.rejects(`select * from public.hole_ratings`, [], 'permission denied');
  });
});

test('hole_rating_stats appears only at >= 3 raters', async () => {
  await tx(async (t) => {
    const users = await seedUsers(t, 1, 2, 3);
    const place = await seedPlace(t);
    const [h1] = await seedHoles(t, place, 1);
    const ratings = [12, 14, 17];
    for (let i = 0; i < 2; i++) {
      await t.as(users[i]);
      await t.q(`insert into public.hole_ratings (user_id, hole_id, rating) values ($1, $2, $3)`,
        [users[i], h1, ratings[i]]);
    }
    await t.asAnon();
    assert.equal(await t.val(`select count(*)::int from public.hole_rating_stats where hole_id = $1`, [h1]), 0);
    await t.as(users[2]);
    await t.q(`insert into public.hole_ratings (user_id, hole_id, rating) values ($1, $2, $3)`,
      [users[2], h1, ratings[2]]);
    await t.asAnon();
    const row = await t.one(`select avg_rating::float8 avg, rating_count from public.hole_rating_stats where hole_id = $1`, [h1]);
    assert.deepEqual(row, { avg: 14, rating_count: 3 });
    const holes = await t.val(`select public.course_holes($1)`, [place]);
    assert.deepEqual(holes[0].rating, { avg: 14, count: 3 });
  });
});

test('reward caps: hole rating +1 max 18/day and once per hole; condition report +5 max 4/day', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    const holes = await seedHoles(t, place, 20);
    await t.as(a);
    for (const h of holes) {
      await t.q(`insert into public.hole_ratings (user_id, hole_id, rating) values ($1, $2, 10)`, [a, h]);
    }
    // re-rating (update) and delete + re-insert never pay again
    await t.q(`update public.hole_ratings set rating = 12 where hole_id = $1`, [holes[0]]);
    await t.q(`delete from public.hole_ratings where hole_id = $1`, [holes[0]]);
    await t.q(`insert into public.hole_ratings (user_id, hole_id, rating) values ($1, $2, 10)`, [a, holes[0]]);
    const hr = await t.one(`select count(*)::int n, sum(points)::int pts from public.reward_events where kind = 'hole_rating'`);
    assert.deepEqual(hr, { n: 18, pts: 18 });

    const places = [];
    for (let i = 0; i < 6; i++) places.push(await seedPlace(t));
    await t.as(a);
    for (const p of places) {
      await t.q(`select public.report_condition($1, 'greens', 'good', 'Rolling fast')`, [p]);
    }
    // refresh of an existing report: no extra reward
    await t.q(`select public.report_condition($1, 'greens', 'ok', 'slower now')`, [places[0]]);
    const cr = await t.one(`select count(*)::int n, sum(points)::int pts from public.reward_events where kind = 'condition_report'`);
    assert.deepEqual(cr, { n: 4, pts: 20 });

    const mine = await t.val(`select public.my_rewards()`);
    assert.equal(mine.points, 38);
    assert.equal(mine.level, 1);
    assert.equal(mine.nextLevelAt, 50);
    assert.equal(mine.recent.length, 5);
    assert.deepEqual(Object.keys(mine.recent[0]).sort(), ['created_at', 'kind', 'points']);

    // b sees none of a's rewards, and cannot mint any
    await t.as(b);
    assert.equal(await t.val(`select count(*)::int from public.reward_events`), 0);
    await t.rejects(`insert into public.reward_events (user_id, kind, points) values ($1, 'photo_approved', 1000)`,
      [b], 'permission denied');
    const theirs = await t.val(`select public.my_rewards()`);
    assert.deepEqual(theirs, { points: 0, level: 1, nextLevelAt: 50, recent: [] });
    await t.rejects(`select private.grant_reward($1, 'photo_approved', 1000, null, null)`, [b], 'permission denied');
  });
});

test('my_rewards levels at 0/50/150/400/1000', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    await t.asAdmin();
    await t.q(`insert into public.reward_events (user_id, kind, points, ref_id)
               select $1, 'photo_approved', 25, gen_random_uuid() from generate_series(1, 40)`, [a]);
    await t.as(a);
    const r = await t.val(`select public.my_rewards()`);
    assert.equal(r.points, 1000);
    assert.equal(r.level, 5);
    assert.equal(r.nextLevelAt, null);
  });
});

test('course_holes returns ordered holes with tees, elevation and null rating below threshold', async () => {
  await tx(async (t) => {
    const place = await seedPlace(t);
    const [h1] = await seedHoles(t, place, 3);
    await t.q(`insert into public.hole_tees (hole_id, name, color, yards) values
               ($1, 'White', '#fff', 350), ($1, 'Blue', '#00f', 380)`, [h1]);
    await t.asAnon();
    const holes = await t.val(`select public.course_holes($1)`, [place]);
    assert.deepEqual(holes.map((h) => h.number), [1, 2, 3]);
    assert.equal(holes[0].elevChangeFt, 46);
    assert.deepEqual(holes[0].tees.map((x) => x.name), ['Blue', 'White']);
    assert.equal(holes[0].rating, null);
    assert.ok(Math.abs(holes[0].tee.lat - 37.701) < 1e-9);
  });
});

test('hole_ratings: client upsert on (user_id, hole_id) with updated_at, and delete to clear', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    const place = await seedPlace(t);
    const [h1] = await seedHoles(t, place, 1);
    await t.as(a);
    const upsert = `insert into public.hole_ratings (user_id, hole_id, rating, updated_at)
                    values ($1, $2, $3, $4)
                    on conflict (user_id, hole_id) do update
                      set rating = excluded.rating, updated_at = excluded.updated_at`;
    await t.q(upsert, [a, h1, 12, '2000-01-01T00:00:00Z']);
    await t.q(upsert, [a, h1, 18, '2000-01-01T00:00:00Z']);
    const row = await t.one(`select rating, updated_at > now() - interval '1 minute' as fresh from public.hole_ratings`);
    assert.deepEqual(row, { rating: 18, fresh: true }, 'server stamps updated_at');
    assert.equal(await t.val(`select count(*)::int from public.reward_events`), 1, 'upsert pays once');
    await t.q(`delete from public.hole_ratings where user_id = $1 and hole_id = $2`, [a, h1]);
    assert.equal(await t.val(`select count(*)::int from public.hole_ratings`), 0);
  });
});
