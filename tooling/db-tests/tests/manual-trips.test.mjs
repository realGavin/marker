import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendTripStop, moveTripStop, sameTripStops, shorterItinerary } from '../../../apps/mobile/src/lib/trip-edits.ts';
import { seedPlace, seedUsers, tx } from '../harness.mjs';

function day(number, ids) {
  return { day: number, note: '', places: ids.map(id => ({ id })) };
}

test('append and move preserve every stop at both itinerary limits', () => {
  const fullDay = day(1, Array.from({ length: 8 }, (_, i) => String(i)));
  const days = Array.from({ length: 14 }, (_, i) => ({ ...fullDay, day: i + 1 }));
  assert.equal(appendTripStop(days, { id: 'extra' }), null);
  assert.equal(moveTripStop(days, 1, 0, -1), days);
  assert.equal(moveTripStop(days, 0, 7, 1), days);
  assert.deepEqual(appendTripStop([], { id: 'one' }), [day(1, ['one'])]);
  assert.deepEqual(appendTripStop([fullDay], { id: 'next' }), [fullDay, day(2, ['next'])]);
  const original = [day(1, ['a', 'b']), day(2, ['c'])];
  const moved = moveTripStop(original, 0, 1, 1);
  assert.deepEqual(moved, [day(1, ['a']), day(2, ['b', 'c'])]);
  assert.deepEqual(moveTripStop(moved, 1, 0, -1), original);
  assert.deepEqual(moveTripStop(original, 0, 0, 1), [day(1, ['b', 'a']), day(2, ['c'])]);
  assert.equal(sameTripStops({ days: original }, { days: moved }), false);
  assert.equal(sameTripStops({ days: original }, { days: [day(1, ['a']), day(2, ['c'])] }), false);
});

test('manual writes return grounded stops, reject stale itinerary and metadata snapshots, and spend zero turns', async () => {
  await tx(async t => {
    const [owner, member, stranger] = await seedUsers(t, 1, 2, 3);
    const place = await seedPlace(t, { slug: 'trip-course' });
    await t.as(owner);
    const draft = await t.one(`insert into trip_plans(user_id,request,itinerary,title)
      values ($1,'{}',$2,'My trip') returning id,invite_code,version`,
      [owner, { days: [day(1, [])] }]);
    await t.as(member);
    await t.q('select join_trip($1)', [draft.invite_code]);
    const snapshot = { days: [day(1, [place])] };
    const edit = `update trip_plans set itinerary=$1 where id=$2 and version=$3 returning itinerary,version`;
    const saved = await t.one(edit, [snapshot, draft.id, draft.version]);
    assert.equal(sameTripStops(snapshot, saved.itinerary), true);
    assert.equal(saved.itinerary.days[0].places[0].slug, 'trip-course');
    await t.as(owner);
    assert.deepEqual(await t.q(edit, [snapshot, draft.id, draft.version]), []);
    await t.q("update trip_plans set title='Updated', start_date='2027-02-20' where id=$1", [draft.id]);
    for (const predicate of ["title='My trip'", 'start_date is null']) {
      assert.deepEqual(await t.q(`update trip_plans set title='Stale' where id=$1 and version=$2 and ${predicate} returning id`, [draft.id, saved.version]), []);
    }
    await t.as(stranger);
    assert.deepEqual(await t.q(edit, [snapshot, draft.id, saved.version]), []);
    await t.asAdmin();
    assert.equal(await t.val('select count(*)::int from plan_turns'), 0);
  });
});

test('saving itinerary courses twice preserves existing played status, rating and note', async () => {
  await tx(async t => {
    const [user] = await seedUsers(t, 1);
    const played = await seedPlace(t, { slug: 'played' });
    const unplayed = await seedPlace(t, { slug: 'new' });
    await t.as(user);
    await t.q("insert into place_logs(user_id,place_id,status,rating,note) values ($1,$2,'visited',16,'My note')", [user, played]);
    for (let attempt = 0; attempt < 2; attempt++) {
      await t.q(`insert into place_logs(user_id,place_id,status) values ($1,$2,'want'),($1,$3,'want')
        on conflict(user_id,place_id) do nothing`, [user, played, unplayed]);
    }
    assert.deepEqual(await t.one('select status,rating,note from place_logs where place_id=$1', [played]),
      { status: 'visited', rating: 16, note: 'My note' });
    assert.equal(await t.val('select count(*)::int from place_logs'), 2);
  });
});

test('trip workspace locks survive replacement, shortlists persist independently and members use versioned writes', async () => {
  await tx(async t => {
    const [owner, member, stranger] = await seedUsers(t, 1, 2, 3);
    const anchor = await seedPlace(t,{slug:'anchor'});
    const alternative = await seedPlace(t,{slug:'alternative'});
    await t.as(owner);
    const row = await t.one("insert into trip_plans(user_id,request,itinerary,locked_courses) values($1,'{}',$2,$3) returning id,invite_code,version",
      [owner,{days:[day(1,[anchor])]},[anchor]]);
    await t.as(member);
    await t.q('select join_trip($1)',[row.invite_code]);
    const saved = await t.one("update trip_plans set shortlisted='{alternative}' where id=$1 and version=$2 returning version",[row.id,row.version]);
    assert.ok(saved.version > row.version);
    assert.deepEqual(await t.q("update trip_plans set completed=true where id=$1 and version=$2 returning id",[row.id,row.version]), []);
    await assert.rejects(t.q('update trip_plans set itinerary=$2 where id=$1',[row.id,{days:[day(1,[alternative])]}]), /Unlock the course/);
  });
});

test('a shorter itinerary preview preserves day sizes, notes and locked slots', () => {
  const itinerary = {summary:'',days:[{...day(1,['0','10']),note:'Meet at breakfast'},day(2,['1','11'])]};
  const distance = (a,b) => Math.abs(Number(a.id)-Number(b.id));
  const result = shorterItinerary(itinerary,['0','11'],distance);
  assert.equal(result.saving,18);
  assert.deepEqual(result.itinerary.days.map(d=>d.places.map(p=>p.id)),[['0','1'],['10','11']]);
  assert.equal(result.itinerary.days[0].note,'Meet at breakfast');
  assert.equal(shorterItinerary(itinerary,['0','1','10','11'],distance),null);
});

test('a new owned draft persists unscheduled courses and assigns one atomically without spending a turn', async () => {
  await tx(async t => {
    const [owner, stranger] = await seedUsers(t, 1, 2);
    const first = await seedPlace(t, { slug: 'first-choice' });
    await seedPlace(t, { slug: 'backup-choice' });
    await t.as(owner);
    const insert = "insert into trip_plans(user_id,request,itinerary,shortlisted) values($1,'{}',$2,$3) returning id,itinerary,shortlisted,version";
    const result = await t.one(insert, [owner, {days:[day(1,[])]}, ['first-choice']]);
    assert.deepEqual(result.itinerary.days[0].places, []);
    assert.deepEqual(result.shortlisted, ['first-choice']);
    const added = await t.one("update trip_plans set shortlisted=$1 where id=$2 and version=$3 returning itinerary,shortlisted,version",
      [['first-choice','backup-choice'], result.id, result.version]);
    assert.deepEqual(added.itinerary.days[0].places, []);
    const scheduled = await t.one("update trip_plans set itinerary=$1,shortlisted=$2 where id=$3 and version=$4 returning itinerary,shortlisted",
      [{days:[day(1,[first])]}, ['backup-choice'], result.id, added.version]);
    assert.equal(scheduled.itinerary.days[0].places[0].slug, 'first-choice');
    assert.deepEqual(scheduled.shortlisted, ['backup-choice']);
    await t.asAdmin();
    assert.equal(await t.val('select count(*)::int from plan_turns'), 0);
    await t.as(stranger);
    await assert.rejects(t.q(insert, [owner, {days:[day(1,[])]}, ['backup-choice']]), /row-level security/);
  });
});
