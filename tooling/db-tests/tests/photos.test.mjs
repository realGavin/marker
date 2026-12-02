// Golfer photos: submit forces pending + daily cap; visibility (own / approved /
// blocked); approval trigger -> hole_views + reward; best_hole_views priority;
// report_content('photo'); storage own-folder policy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tx, seedUsers, seedPlace, seedHoles } from '../harness.mjs';

async function upload(t, userId, name = `${randomUUID()}.jpg`) {
  await t.as(userId);
  const path = `${userId}/${name}`;
  await t.q(`insert into storage.objects (bucket_id, name, owner) values ('course-photos', $1, $2)`,
    [path, userId]);
  return path;
}

async function submit(t, userId, placeId, holeId, kind = 'tee_view') {
  const path = await upload(t, userId);
  return t.val(`select public.submit_course_photo($1, $2, $3, 92.5, $4)`,
    [placeId, holeId, kind, path]);
}

async function approve(t, photoId, url = `https://tiles.example/ugc/${photoId}.jpg`) {
  await t.asService();
  await t.q(`update public.course_photos set status = 'approved', public_url = $2 where id = $1`,
    [photoId, url]);
}

test('submit_course_photo forces status pending and fills server columns', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    const place = await seedPlace(t);
    const [h1] = await seedHoles(t, place, 1);
    const id = await submit(t, a, place, h1);
    const row = await t.one(`select status, public_url, reviewed_at, user_id, heading_deg
                             from public.course_photos where id = $1`, [id]);
    assert.equal(row.status, 'pending');
    assert.equal(row.public_url, null);
    assert.equal(row.reviewed_at, null);
    assert.equal(row.user_id, a);
    assert.equal(row.heading_deg, 92.5);
  });
});

test('submit_course_photo validates path, upload, hole/course match and kind', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    const other = await seedPlace(t);
    const [h1] = await seedHoles(t, place, 1);
    const bPath = await upload(t, b);
    await t.as(a);
    // someone else's folder
    await t.rejects(`select public.submit_course_photo($1, $2, 'tee_view', null, $3)`,
      [place, h1, bPath], 'invalid_path');
    // not uploaded
    await t.rejects(`select public.submit_course_photo($1, $2, 'tee_view', null, $3)`,
      [place, h1, `${a}/${randomUUID()}.jpg`], 'not_uploaded');
    const aPath = await upload(t, a);
    await t.rejects(`select public.submit_course_photo($1, $2, 'tee_view', null, $3)`,
      [other, h1, aPath], 'invalid_hole');
    await t.rejects(`select public.submit_course_photo($1, null, 'tee_view', null, $2)`,
      [place, aPath], 'invalid_hole');
    await t.rejects(`select public.submit_course_photo($1, $2, 'selfie', null, $3)`,
      [place, h1, aPath], 'invalid_kind');
    const id = await t.val(`select public.submit_course_photo($1, null, 'general', null, $2)`,
      [place, aPath]);
    assert.ok(id);
    await t.rejects(`select public.submit_course_photo($1, null, 'general', null, $2)`,
      [place, aPath], 'duplicate_photo');
    await t.asAnon();
    await t.rejects(`select public.submit_course_photo($1, null, 'general', null, $2)`,
      [place, aPath], /permission denied|not_signed_in/);
  });
});

test('submit_course_photo enforces 20 per user per 24h (deleting does not refund)', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    for (let i = 0; i < 20; i++) {
      await submit(t, a, place, null, 'general');
    }
    await t.as(a);
    await t.q(`delete from public.course_photos where user_id = $1`, [a]);
    const path = await upload(t, a);
    await t.rejects(`select public.submit_course_photo($1, null, 'general', null, $2)`,
      [place, path], 'too_many_photos');
    // another user is unaffected
    assert.ok(await submit(t, b, place, null, 'general'));
  });
});

test('clients cannot insert or update course_photos directly', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    const place = await seedPlace(t);
    const id = await submit(t, a, place, null, 'general');
    await t.as(a);
    await t.rejects(`insert into public.course_photos (place_id, user_id, storage_path, kind, status)
                     values ($1, $2, 'x/y.jpg', 'general', 'approved')`, [place, a], 'permission denied');
    await t.rejects(`update public.course_photos set status = 'approved' where id = $1`, [id],
      'permission denied');
    // even the service key cannot insert an already-approved row: forced pending
    await t.asService();
    const forced = await t.val(`insert into public.course_photos (place_id, user_id, storage_path, kind, status)
                                values ($1, $2, 'svc/z.jpg', 'general', 'approved') returning status`, [place, a]);
    assert.equal(forced, 'pending');
  });
});

test('pending photos are invisible to others; approved are visible; blocked authors hidden', async () => {
  await tx(async (t) => {
    const [a, b, c] = await seedUsers(t, 1, 2, 3);
    const place = await seedPlace(t);
    const id = await submit(t, a, place, null, 'general');

    await t.as(a);
    assert.equal(await t.val(`select count(*)::int from public.course_photos`), 1, 'own pending visible');
    await t.as(b);
    assert.equal(await t.val(`select count(*)::int from public.course_photos`), 0, 'pending hidden');
    await t.asAnon();
    await t.rejects(`select * from public.course_photos`, [], 'permission denied');

    await approve(t, id);
    await t.as(b);
    assert.equal(await t.val(`select count(*)::int from public.course_photos where id = $1`, [id]), 1);

    // b blocks a -> hidden from b; c blocked by a -> also hidden from c (symmetric)
    await t.as(b);
    await t.q(`select public.block_user($1)`, [a]);
    assert.equal(await t.val(`select count(*)::int from public.course_photos`), 0);
    await t.as(a);
    await t.q(`select public.block_user($1)`, [c]);
    await t.as(c);
    assert.equal(await t.val(`select count(*)::int from public.course_photos`), 0);
    await t.as(a);
    assert.equal(await t.val(`select count(*)::int from public.course_photos`), 1, 'author still sees own');
  });
});

test('approval trigger creates a hole_views row (photo) and a +25 reward, once', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    const place = await seedPlace(t);
    const [h1] = await seedHoles(t, place, 1);
    const id = await submit(t, a, place, h1, 'tee_view');
    await approve(t, id);
    await t.asAdmin();
    const views = await t.q(`select kind, source, asset_url, active from public.hole_views where photo_id = $1`, [id]);
    assert.deepEqual(views, [{ kind: 'tee_ahead', source: 'photo',
      asset_url: `https://tiles.example/ugc/${id}.jpg`, active: true }]);
    const reviewed = await t.val(`select reviewed_at is not null from public.course_photos where id = $1`, [id]);
    assert.equal(reviewed, true);

    // reject then re-approve: view toggles, reward is not paid twice
    await t.asService();
    await t.q(`update public.course_photos set status = 'rejected', reject_reason = '<b>blurry</b>' where id = $1`, [id]);
    await t.asAdmin();
    assert.equal(await t.val(`select active from public.hole_views where photo_id = $1`, [id]), false);
    assert.equal(await t.val(`select reject_reason from public.course_photos where id = $1`, [id]), 'blurry');
    await approve(t, id);
    await t.asAdmin();
    assert.equal(await t.val(`select count(*)::int from public.hole_views where photo_id = $1 and active`, [id]), 1);

    await t.as(a);
    const rewards = await t.q(`select kind, points, ref_id from public.reward_events`);
    assert.deepEqual(rewards, [{ kind: 'photo_approved', points: 25, ref_id: id }]);
  });
});

test('general photos and photos without a hole earn a reward but no hole view', async () => {
  await tx(async (t) => {
    const [a] = await seedUsers(t, 1);
    const place = await seedPlace(t);
    const id = await submit(t, a, place, null, 'general');
    await approve(t, id);
    await t.asAdmin();
    assert.equal(await t.val(`select count(*)::int from public.hole_views`), 0);
    assert.equal(await t.val(`select count(*)::int from public.reward_events where ref_id = $1`, [id]), 1);
  });
});

test('best_hole_views priority: photo > drone > ai_render, newest first; blocked photo falls back', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    const [h1, h2] = await seedHoles(t, place, 2);
    await t.asService();
    await t.q(`insert into public.hole_views (place_id, hole_id, kind, source, asset_url, created_at) values
      ($1, $2, 'tee_ahead', 'ai_render', 'https://x/ai-new.jpg', now()),
      ($1, $2, 'tee_ahead', 'drone',     'https://x/drone-old.jpg', now() - interval '2 days'),
      ($1, $2, 'tee_ahead', 'drone',     'https://x/drone-new.jpg', now() - interval '1 day'),
      ($1, $3, 'tee_ahead', 'ai_render', 'https://x/h2-ai-old.jpg', now() - interval '3 days'),
      ($1, $3, 'tee_ahead', 'ai_render', 'https://x/h2-ai-new.jpg', now() - interval '1 day'),
      ($1, $3, 'tee_left',  'ai_render', 'https://x/h2-left.jpg', now()),
      ($1, null, 'overview', 'ai_render', 'https://x/overview.jpg', now())`, [place, h1, h2]);
    await t.q(`insert into public.hole_views (place_id, hole_id, kind, source, asset_url, active)
               values ($1, $2, 'tee_ahead', 'drone', 'https://x/inactive.jpg', false)`, [place, h2]);

    const pick = async () => Object.fromEntries((await t.q(
      `select coalesce(hole_id::text, 'overview') || ':' || kind as k, asset_url
       from public.best_hole_views where place_id = $1`, [place])).map((r) => [r.k, r.asset_url]));

    await t.as(b);
    let views = await pick();
    assert.equal(views[`${h1}:tee_ahead`], 'https://x/drone-new.jpg', 'drone beats ai_render');
    assert.equal(views[`${h2}:tee_ahead`], 'https://x/h2-ai-new.jpg', 'newest ai_render, inactive ignored');
    assert.equal(views[`${h2}:tee_left`], 'https://x/h2-left.jpg');
    assert.equal(views['overview:overview'], 'https://x/overview.jpg');
    assert.equal(Object.keys(views).length, 4);

    const id = await submit(t, a, place, h1, 'tee_view');
    await t.as(b);
    assert.equal((await pick())[`${h1}:tee_ahead`], 'https://x/drone-new.jpg', 'pending photo not used');
    await approve(t, id, 'https://x/photo.jpg');
    await t.as(b);
    assert.equal((await pick())[`${h1}:tee_ahead`], 'https://x/photo.jpg', 'photo beats drone');
    await t.asAnon();
    assert.equal((await pick())[`${h1}:tee_ahead`], 'https://x/photo.jpg', 'anon reads the view');

    await t.as(b);
    await t.q(`select public.block_user($1)`, [a]);
    assert.equal((await pick())[`${h1}:tee_ahead`], 'https://x/drone-new.jpg', 'blocked author falls back');

    await t.rejects(`select * from public.hole_views`, [], 'permission denied');
  });
});

test('report_content accepts photo targets, keeps not_found and the rate cap', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    const place = await seedPlace(t);
    const id = await submit(t, a, place, null, 'general');
    await t.as(b);
    await t.q(`select public.report_content('photo', $1, '<i>spam</i>')`, [id]);
    await t.q(`select public.report_content('photo', $1, 'again')`, [id]); // absorbed
    await t.rejects(`select public.report_content('photo', $1, 'x')`, [randomUUID()], 'not_found');
    await t.rejects(`select public.report_content('video', $1, 'x')`, [id], 'invalid_target');
    await t.rejects(`select public.report_content('profile', $1, 'x')`, [b], 'own_profile');
    await t.asAdmin();
    const rows = await t.q(`select target_type, reason, author_id, content_title
                            from public.admin_open_content_reports where target_id = $1`, [id]);
    assert.deepEqual(rows, [{ target_type: 'photo', reason: 'spam', author_id: a,
      content_title: 'general photo (pending)' }]);
    // the rolling cap of 20 attempts/hour still applies. 2 attempts counted above:
    // the three that raised were rolled back with their statement, as in production.
    await t.as(b);
    for (let i = 0; i < 18; i++) await t.q(`select public.report_content('photo', $1, null)`, [id]);
    await t.rejects(`select public.report_content('photo', $1, null)`, [id], 'too_many_reports');
  });
});

test('storage: course-photos is private and uploads only into your own folder', async () => {
  await tx(async (t) => {
    const [a, b] = await seedUsers(t, 1, 2);
    await t.asAdmin();
    assert.equal(await t.val(`select public from storage.buckets where id = 'course-photos'`), false);
    await t.as(a);
    await t.rejects(`insert into storage.objects (bucket_id, name) values ('course-photos', $1)`,
      [`${b}/${randomUUID()}.jpg`], 'row-level security');
    await t.rejects(`insert into storage.objects (bucket_id, name) values ('course-photos', $1)`,
      [`${randomUUID()}.jpg`], 'row-level security');
    await t.q(`insert into storage.objects (bucket_id, name) values ('course-photos', $1)`,
      [`${a}/${randomUUID()}.jpg`]);
    assert.equal(await t.val(`select count(*)::int from storage.objects`), 0, 'no select policy');
    await t.asAnon();
    await t.rejects(`insert into storage.objects (bucket_id, name) values ('course-photos', $1)`,
      [`${a}/${randomUUID()}.jpg`], 'row-level security');
  });
});
