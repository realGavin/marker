// holes_near, greenness trend, summaries, golfer_preferences isolation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tx, seedUsers, seedPlace, seedHoles } from '../harness.mjs';

test('holes_near: authenticated only, radius clamped to 150 m, nearest first', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    const place = await seedPlace(t);
    // tees at +0.001 deg lat steps (~111 m apart) north of 37.7
    const [h1] = await seedHoles(t, place, 4);
    await t.q(`insert into public.hole_tees (hole_id, name, position)
               values ($1, 'Red', st_point(-122.4, 37.70105)::geography)`, [h1]);
    await t.as(a);
    // standing 10 m south of hole 1's back tee
    const near = await t.q(`select number, distance_m, slug from public.holes_near(37.70091, -122.4)`);
    assert.equal(near.length, 1);
    assert.equal(near[0].number, 1);
    assert.ok(near[0].distance_m < 15);
    // radius 100000 is clamped to 150 m: holes 1 (10 m) and 2 (~121 m) only, not 3 (~232 m)
    const wide = await t.q(`select number from public.holes_near(37.70091, -122.4, 100000)`);
    assert.deepEqual(wide.map((r) => r.number), [1, 2]);
    await t.rejects(`select * from public.holes_near(91, 0)`, [], 'invalid_location');
    await t.asAnon();
    await t.rejects(`select * from public.holes_near(37.70091, -122.4)`, [], 'permission denied');
  });
});

test('holes / greenness / summaries are public read and not client-writable', async () => {
  await tx(async (t) => {
    const place = await seedPlace(t);
    await seedHoles(t, place, 1);
    await t.q(`insert into public.course_greenness (place_id, observed_on, ndvi, status) values
               ($1, current_date - 200, 0.2, 'dormant'), ($1, current_date - 7, 0.6, 'green')`, [place]);
    await t.q(`insert into public.course_summaries (place_id, summary, aspects, source_counts)
               values ($1, 'Fast greens, big views.',
                       '{"views":{"text":"Ocean on 7","tone":"positive"},"pace":null}',
                       '{"notes":3,"conditions":2,"photos":0}')`, [place]);
    await t.rejects(`insert into public.course_summaries (place_id, summary, source_counts)
                     values ($1, 'thin', '{"notes":2}')`, [await seedPlace(t)], 'check constraint');
    await t.rejects(`insert into public.course_summaries (place_id, summary, aspects, source_counts)
                     values ($1, 'bad', '{"food":{"text":"x","tone":"positive"}}', '{"notes":9}')`,
      [await seedPlace(t)], 'check constraint');
    await t.asAnon();
    assert.equal(await t.val(`select count(*)::int from public.holes where place_id = $1`, [place]), 1);
    const trend = await t.q(`select status from public.course_greenness_trend($1)`, [place]);
    assert.deepEqual(trend.map((r) => r.status), ['green']);
    const long = await t.q(`select status from public.course_greenness_trend($1, 1000)`, [place]);
    assert.deepEqual(long.map((r) => r.status), ['dormant', 'green']);
    assert.equal(await t.val(`select summary from public.course_summaries where place_id = $1`, [place]),
      'Fast greens, big views.');
    const [u] = await seedUsers(t, 9);
    await t.as(u);
    await t.rejects(`insert into public.holes (place_id, number) values ($1, 2)`, [place], 'permission denied');
    await t.rejects(`update public.course_greenness set status = 'brown'`, [], 'permission denied');
    await t.rejects(`delete from public.course_summaries`, [], 'permission denied');
  });
});

test('golfer_preferences: crud own, invisible to others, validated', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    await t.as(a);
    await t.q(`insert into public.golfer_preferences (user_id, styles, difficulty, price_bands, max_drive_min, walkable)
               values ($1, '{links,coastal}', 'moderate', '{$$}', 90, true)`, [a]);
    await t.rejects(`update public.golfer_preferences set max_drive_min = 500`, [], 'check constraint');
    await t.rejects(`update public.golfer_preferences set styles = '{jungle}'`, [], 'check constraint');
    await t.as(b);
    assert.equal(await t.val(`select count(*)::int from public.golfer_preferences`), 0);
    await t.rejects(`insert into public.golfer_preferences (user_id) values ($1)`, [a], 'row-level security');
    const del = await t.q(`delete from public.golfer_preferences returning 1`);
    assert.equal(del.length, 0);
    await t.asAnon();
    await t.rejects(`select * from public.golfer_preferences`, [], 'permission denied');
  });
});

test('place_logs.note_public defaults false and stays owner-only', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    await t.as(a);
    await t.q(`insert into public.place_logs (user_id, place_id, status, note) values ($1, $2, 'visited', 'great')`, [a, place]);
    assert.equal(await t.val(`select note_public from public.place_logs`), false);
    await t.q(`update public.place_logs set note_public = true`);
    await t.as(b);
    assert.equal(await t.val(`select count(*)::int from public.place_logs`), 0);
  });
});
