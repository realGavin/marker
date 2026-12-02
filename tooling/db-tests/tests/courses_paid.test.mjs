// For courses (paid): managers, subscriptions, notices, events, analytics,
// booking channels, embed counter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tx, seedUsers, seedPlace, seedSubscription, seedManager } from '../harness.mjs';

const hash = (s) => createHash('sha256').update(s).digest('hex');

test('course_subscriptions and course_managers are not writable by clients', async () => {
  await tx(async (t) => {
    const [m, other] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    await seedManager(t, place, m);
    await seedSubscription(t, place, 'tour');
    const unpaid = await seedPlace(t);
    await t.as(m);
    await t.rejects(`update public.course_subscriptions set plan = 'pro'`, [], 'permission denied');
    await t.rejects(`insert into public.course_subscriptions (place_id, plan, status, current_period_end)
                     values ($1, 'pro', 'active', now() + interval '1 year')`, [unpaid], 'permission denied');
    await t.rejects(`delete from public.course_subscriptions`, [], 'permission denied');
    await t.rejects(`insert into public.course_managers (place_id, user_id) values ($1, $2)`,
      [place, other], 'permission denied');
    // managers read their own course's subscription; others read nothing
    assert.equal(await t.val(`select plan from public.course_subscriptions`), 'tour');
    assert.equal(await t.val(`select count(*)::int from public.course_managers`), 1);
    await t.as(other);
    assert.equal(await t.val(`select count(*)::int from public.course_subscriptions`), 0);
    assert.equal(await t.val(`select count(*)::int from public.course_managers`), 0);
    await t.rejects(`insert into public.course_managers (place_id, user_id) values ($1, $2)`,
      [place, other], 'permission denied');
    await t.asAnon();
    await t.rejects(`select * from public.course_subscriptions`, [], 'permission denied');
    // the service role (stripe-webhook) can write
    await t.asService();
    await t.q(`update public.course_subscriptions set plan = 'pro' where place_id = $1`, [place]);
    assert.equal(await t.val(`select plan from public.course_subscriptions where place_id = $1`, [place]), 'pro');
  });
});

test('course_notices: writable only by a manager whose course has an active pro plan', async () => {
  await tx(async (t) => {
    const [m, golfer, m2] = await seedUsers(t, 1, 2, 3);
    const place = await seedPlace(t);
    const place2 = await seedPlace(t);
    await seedManager(t, place, m);
    await seedManager(t, place2, m2);
    const ins = `insert into public.course_notices (place_id, kind, title, body, starts_on)
                 values ($1, 'aeration', $2, 'Greens punched Mon-Tue', current_date) returning id, author_id, title`;

    await t.as(m);
    await t.rejects(ins, [place, 'Aeration'], 'row-level security'); // no plan
    await seedSubscription(t, place, 'tour');
    await t.as(m);
    await t.rejects(ins, [place, 'Aeration'], 'row-level security'); // tour plan lacks condition_feed
    await seedSubscription(t, place, 'pro', { status: 'past_due' });
    await t.as(m);
    await t.rejects(ins, [place, 'Aeration'], 'row-level security'); // not active
    await seedSubscription(t, place, 'pro', { days: -1 });
    await t.as(m);
    await t.rejects(ins, [place, 'Aeration'], 'row-level security'); // period ended
    await seedSubscription(t, place, 'pro');
    await t.as(m);
    const row = await t.one(ins, [place, '<b>Aeration</b>  week']);
    assert.equal(row.author_id, m);
    assert.equal(row.title, 'Aeration week');
    await t.q(`update public.course_notices set title = 'Aeration done' where id = $1`, [row.id]);

    // another course's manager, a golfer, anon: no writes
    await seedSubscription(t, place2, 'pro');
    for (const who of [m2, golfer]) {
      await t.as(who);
      await t.rejects(ins, [place, 'x'], 'row-level security');
      const upd = await t.q(`update public.course_notices set title = 'hijack' returning 1`);
      assert.equal(upd.length, 0);
      const del = await t.q(`delete from public.course_notices returning 1`);
      assert.equal(del.length, 0);
    }
    await t.asAnon();
    await t.rejects(ins, [place, 'x'], 'permission denied');

    // public read of current notices; old ones hidden (but visible to the manager)
    await t.asAdmin();
    await t.q(`insert into public.course_notices (place_id, kind, title, starts_on, ends_on)
               values ($1, 'closure', 'Old closure', current_date - 30, current_date - 10)`, [place]);
    await t.asAnon();
    const titles = (await t.q(`select title from public.course_notices order by title`)).map((r) => r.title);
    assert.deepEqual(titles, ['Aeration done']);
    await t.as(m);
    assert.equal(await t.val(`select count(*)::int from public.course_notices`), 2);
    await t.q(`delete from public.course_notices where id = $1`, [row.id]);
    assert.equal(await t.val(`select count(*)::int from public.course_notices`), 1);
  });
});

test('track_course_event: deduped per user/place/kind/day; no user ids exposed', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    await t.as(a);
    assert.equal(await t.val(`select public.track_course_event($1, 'view')`, [place]), true);
    assert.equal(await t.val(`select public.track_course_event($1, 'view')`, [place]), false);
    assert.equal(await t.val(`select public.track_course_event($1, 'booking_click', 'golfnow')`, [place]), true);
    await t.rejects(`select public.track_course_event($1, 'embed_view')`, [place], 'invalid_kind');
    await t.rejects(`select public.track_course_event($1, 'booking_click', 'evil.com')`, [place], 'invalid_channel');
    await t.as(b);
    assert.equal(await t.val(`select public.track_course_event($1, 'view')`, [place]), true);
    await t.rejects(`select * from public.course_events`, [], 'permission denied');
    await t.rejects(`select * from private.course_event_seen`, [], 'permission denied');
    await t.asAnon();
    await t.rejects(`select public.track_course_event($1, 'view')`, [place], 'permission denied');

    await t.asAdmin();
    const rows = await t.q(`select kind, channel, count from public.course_events where place_id = $1 order by kind`, [place]);
    assert.deepEqual(rows, [
      { kind: 'booking_click', channel: 'golfnow', count: 1 },
      { kind: 'view', channel: '', count: 2 },
    ]);
    const cols = (await t.q(`select column_name from information_schema.columns
                             where table_schema = 'public' and table_name = 'course_events'`)).map((r) => r.column_name);
    assert.ok(!cols.some((c) => /user/.test(c)), `course_events has a user column: ${cols}`);
  });
});

test('track_embed_view: service role only, deduped per visitor hash per day', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    await seedPlace(t, { slug: 'embed-course' });
    const h1 = hash('1.2.3.4' + 'salt' + '2026-12-01');
    const h2 = hash('5.6.7.8' + 'salt' + '2026-12-01');
    await t.asService();
    assert.equal(await t.val(`select public.track_embed_view('embed-course', $1)`, [h1]), true);
    assert.equal(await t.val(`select public.track_embed_view('embed-course', $1)`, [h1]), false);
    assert.equal(await t.val(`select public.track_embed_view('embed-course', $1)`, [h2]), true);
    await t.rejects(`select public.track_embed_view('no-such-course', $1)`, [h1], 'not_found');
    await t.rejects(`select public.track_embed_view('embed-course', '1.2.3.4')`, [], 'invalid_hash');
    await t.as(a);
    await t.rejects(`select public.track_embed_view('embed-course', $1)`, [h1], 'permission denied');
    await t.asAdmin();
    assert.equal(await t.val(`select count from public.course_events where kind = 'embed_view'`), 2);
  });
});

test('course_analytics: manager-only and needs the analytics feature', async () => {
  await tx(async (t) => {
    const [m, golfer] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    await seedManager(t, place, m, 'staff');
    await t.asAdmin();
    await t.q(`insert into public.course_events (place_id, day, kind, channel, count) values
               ($1, current_date - 1, 'view', '', 7), ($1, current_date, 'booking_click', 'golfnow', 2),
               ($1, current_date - 400, 'view', '', 99)`, [place]);
    const call = `select day::text, kind, channel, count from public.course_analytics($1, current_date - 30, current_date)`;
    await t.as(m);
    await t.rejects(call, [place], 'feature_required');
    await seedSubscription(t, place, 'tour');
    await t.as(m);
    const rows = await t.q(call, [place]);
    assert.deepEqual(rows.map((r) => [r.kind, r.count]), [['view', 7], ['booking_click', 2]]);
    await t.rejects(`select * from public.course_analytics($1, current_date, current_date - 1)`, [place], 'invalid_range');
    await t.rejects(`select * from public.course_analytics($1, current_date - 800, current_date)`, [place], 'invalid_range');
    const mine = await t.q(`select slug, role, plan, features from public.my_managed_courses()`);
    assert.equal(mine.length, 1);
    assert.deepEqual(mine[0].features, ['drone_tour', 'embed', 'analytics']);
    await t.as(golfer);
    await t.rejects(call, [place], 'not_manager');
    assert.equal((await t.q(`select * from public.my_managed_courses()`)).length, 0);
    await t.asAnon();
    await t.rejects(call, [place], 'permission denied');
  });
});

test('booking channels: public read, managers set/remove their own course only', async () => {
  await tx(async (t) => {
    const [m, golfer] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    const other = await seedPlace(t);
    await seedManager(t, place, m);
    await t.asService();
    await t.q(`insert into public.booking_channels (place_id, channel, url, source, detected_at)
               values ($1, 'golfnow', 'https://golfnow.example/c/1', 'detected', now())`, [place]);
    await t.as(m);
    await t.q(`select public.set_booking_channel($1, 'GolfNow', 'https://golfnow.example/c/1?aff=1')`, [place]);
    await t.q(`select public.set_booking_channel($1, 'course_site', 'https://course.example/book')`, [place]);
    await t.rejects(`select public.set_booking_channel($1, 'course_site', 'javascript:alert(1)')`, [place], 'invalid_url');
    await t.rejects(`select public.set_booking_channel($1, 'course_site', 'http://insecure.example')`, [place], 'invalid_url');
    await t.rejects(`select public.set_booking_channel($1, 'myspace', 'https://x.example')`, [place], 'invalid_channel');
    await t.rejects(`select public.set_booking_channel($1, 'golfnow', 'https://x.example')`, [other], 'not_manager');
    await t.rejects(`insert into public.booking_channels (place_id, channel, url, source)
                     values ($1, 'ezlinks', 'https://x.example', 'manager')`, [place], 'permission denied');
    await t.q(`select public.remove_booking_channel($1, 'course_site')`, [place]);
    await t.as(golfer);
    await t.rejects(`select public.remove_booking_channel($1, 'golfnow')`, [place], 'not_manager');
    await t.asAnon();
    const rows = await t.q(`select channel, url, source from public.booking_channels where place_id = $1`, [place]);
    assert.deepEqual(rows, [{ channel: 'golfnow', url: 'https://golfnow.example/c/1?aff=1', source: 'manager' }]);
  });
});

test('course_tours: only published rows are public; not client-writable', async () => {
  await tx(async (t) => {
    const [m] = await seedUsers(t, 1);
    const p1 = await seedPlace(t);
    const p2 = await seedPlace(t);
    await seedManager(t, p1, m);
    await t.q(`insert into public.course_tours (place_id, kind, manifest_url, published) values
               ($1, 'drone_video', 'https://x/tours/a/manifest.json', true),
               ($2, 'drone_video', 'https://x/tours/b/manifest.json', false)`, [p1, p2]);
    await t.asAnon();
    assert.equal(await t.val(`select count(*)::int from public.course_tours`), 1);
    await t.as(m);
    await t.rejects(`update public.course_tours set published = true`, [], 'permission denied');
  });
});
