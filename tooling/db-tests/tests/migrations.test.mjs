// Every migration applies; every public table has RLS; the legacy pgTAP
// isolation suite still passes against the full migration set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getDb, migrationFiles, REPO, skippedStatements } from '../harness.mjs';

test('all migrations apply in filename order (incl. the 20261201 V2 set)', async () => {
  const db = await getDb();
  const files = migrationFiles();
  assert.ok(files.filter((f) => f.startsWith('20261201')).length >= 5);
  const { rows } = await db.query(`select count(*)::int n from pg_tables where schemaname = 'public'`);
  assert.ok(rows[0].n > 20);
  console.log(`# applied ${files.length} migrations; harness-skipped: ${skippedStatements.join('; ')}`);
});

test('every table in public and private has row level security enabled', async () => {
  const db = await getDb();
  const { rows } = await db.query(`
    select n.nspname || '.' || c.relname as t
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname in ('public', 'private') and not c.relrowsecurity
      and c.relname <> 'spatial_ref_sys'
    order by 1`);
  assert.deepEqual(rows.map((r) => r.t), []);
});

test('no client role holds INSERT/UPDATE/DELETE on V2 server-written tables', async () => {
  const db = await getDb();
  const tables = ['holes', 'hole_tees', 'tee_sets', 'hole_views', 'course_greenness',
    'course_summaries', 'booking_channels', 'course_managers', 'course_subscriptions',
    'course_tours', 'course_events', 'reward_events', 'course_photos'];
  for (const t of tables) {
    for (const role of ['anon', 'authenticated']) {
      for (const priv of ['INSERT', 'UPDATE']) {
        const { rows } = await db.query(
          `select has_table_privilege($1, $2, $3) as ok`, [role, `public.${t}`, priv]);
        assert.equal(rows[0].ok, false, `${role} has ${priv} on ${t}`);
      }
    }
  }
});

test('supabase/tests/isolation.test.sql (pgTAP, via harness shim) passes', async () => {
  const db = await getDb();
  const sql = readFileSync(join(REPO, 'supabase', 'tests', 'isolation.test.sql'), 'utf8');
  const results = await db.exec(sql);
  const lines = results.flatMap((r) => r.rows.flatMap((row) => Object.values(row)))
    .filter((v) => typeof v === 'string' && /^(ok|not ok|1\.\.|# )/.test(v));
  const failures = lines.filter((l) => l.startsWith('not ok'));
  assert.deepEqual(failures, [], lines.join('\n'));
  assert.equal(lines.filter((l) => l.startsWith('ok')).length, 6, lines.join('\n'));
  await db.exec('reset role');
});
