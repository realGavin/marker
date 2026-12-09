// Test harness: boots PGlite (Postgres compiled to WASM, in-process, no
// server) with PostGIS + pgcrypto, stubs the slice of the Supabase platform our
// migrations touch (roles, auth.*, storage.*, default privileges), applies
// every migration in supabase/migrations in filename order, and hands tests a
// small API for acting as a specific user inside a rolled-back transaction.
//
// WHAT IS STUBBED (and therefore NOT verified by these tests):
//   * pgvector: PGlite 0.6.1 ships no `vector` extension. A SQL-only stand-in
//     extension is written into PGlite's virtual filesystem: a varlena type
//     `vector` with text I/O (typmod accepted, dimension NOT enforced) and a
//     `<=>` cosine-distance operator implemented in SQL. The ivfflat index in
//     20260727000001 cannot be expressed without pgvector's C access method, so
//     that ONE statement is skipped at apply time (the file is not edited).
//   * pgTAP: a minimal shim (plan / is / throws_ok / finish) so the existing
//     supabase/tests/isolation.test.sql can run unmodified.
//   * Supabase: roles anon / authenticated / service_role (service_role has
//     BYPASSRLS, like the platform), auth.users + auth.uid()/role()/jwt()
//     reading request.jwt.claims, storage.buckets/objects + storage.foldername(),
//     and Supabase's default privileges (anon/authenticated/service_role get
//     ALL on new public tables and EXECUTE on new functions), so the explicit
//     revokes in our migrations are actually exercised.
import { PGlite } from '@electric-sql/pglite';
import { postgis } from '@electric-sql/pglite-postgis';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = join(here, '..', '..');
export const MIGRATIONS_DIR = join(REPO, 'supabase', 'migrations');

const EXT_DIR = '/pglite/share/postgresql/extension';

const VECTOR_STUB = `
create type vector;
create function vector_in(cstring, oid, integer) returns vector
  language internal immutable strict parallel safe as 'textin';
create function vector_out(vector) returns cstring
  language internal immutable strict parallel safe as 'textout';
create function vector_typmod_in(cstring[]) returns integer
  language internal immutable strict parallel safe as 'varchartypmodin';
create type vector (
  input = vector_in, output = vector_out, typmod_in = vector_typmod_in,
  internallength = variable, storage = extended
);
create function vector_to_float8(vector) returns float8[]
  language sql immutable strict as
  $$ select string_to_array(btrim(textin(vector_out($1)), '[] '), ',')::float8[] $$;
create function cosine_distance(vector, vector) returns float8
  language sql immutable strict as $$
  select 1 - sum(a * b) / nullif(sqrt(sum(a * a)) * sqrt(sum(b * b)), 0)
  from unnest(vector_to_float8($1), vector_to_float8($2)) as t(a, b) $$;
create operator <=> (leftarg = vector, rightarg = vector,
  function = cosine_distance, commutator = <=>);
`;

const PGTAP_STUB = `
create function plan(n int) returns text language plpgsql as $$
begin
  perform set_config('tap.planned', n::text, false);
  perform set_config('tap.n', '0', false);
  perform set_config('tap.failed', '0', false);
  return '1..' || n;
end $$;
create function _tap_record(ok boolean, descr text) returns text language plpgsql as $$
declare n int := coalesce(nullif(current_setting('tap.n', true), ''), '0')::int + 1;
begin
  perform set_config('tap.n', n::text, false);
  if not ok then
    perform set_config('tap.failed',
      (coalesce(nullif(current_setting('tap.failed', true), ''), '0')::int + 1)::text, false);
  end if;
  return case when ok then 'ok ' else 'not ok ' end || n || ' - ' || coalesce(descr, '');
end $$;
create function is(have anyelement, want anyelement, descr text default null)
returns text language plpgsql as $$
begin
  return _tap_record(have is not distinct from want,
    descr || case when have is distinct from want
                  then ' (have ' || coalesce(have::text, 'NULL') || ', want '
                       || coalesce(want::text, 'NULL') || ')' else '' end);
end $$;
create function throws_ok(sql text, errcode text, errmsg text default null, descr text default null)
returns text language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    return _tap_record(sqlstate = errcode and (errmsg is null or sqlerrm = errmsg),
      descr || ' (got ' || sqlstate || ': ' || sqlerrm || ')');
  end;
  return _tap_record(false, descr || ' (no exception)');
end $$;
create function finish() returns setof text language plpgsql as $$
declare
  planned int := coalesce(nullif(current_setting('tap.planned', true), ''), '0')::int;
  n int := coalesce(nullif(current_setting('tap.n', true), ''), '0')::int;
  failed int := coalesce(nullif(current_setting('tap.failed', true), ''), '0')::int;
begin
  if n <> planned then return next 'not ok - planned ' || planned || ' ran ' || n; end if;
  if failed > 0 then return next 'not ok - failed ' || failed || ' of ' || n; end if;
  return next '# done ' || n;
end $$;
`;

const SUPABASE_STUB = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role authenticator noinherit login;
grant anon, authenticated, service_role to authenticator;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

-- ------------------------------------------------------------------ auth
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select nullif(auth.jwt() ->> 'role', '')
$$;
grant execute on all functions in schema auth to anon, authenticated, service_role;

-- --------------------------------------------------------------- storage
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key,
  name text not null unique,
  owner uuid,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  owner_id text,
  metadata jsonb,
  path_tokens text[] generated always as (string_to_array(name, '/')) stored,
  version text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  last_accessed_at timestamptz default now(),
  unique (bucket_id, name)
);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
create function storage.foldername(name text) returns text[] language plpgsql immutable as $$
declare _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts, 1) - 1];
end $$;
create function storage.filename(name text) returns text language plpgsql immutable as $$
declare _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[array_length(_parts, 1)];
end $$;
grant execute on all functions in schema storage to anon, authenticated, service_role;
`;

/** Statements PGlite cannot run; skipped at apply time, file untouched. */
const SKIPPED = [
  {
    file: '20260727000001_embeddings_similarity.sql',
    re: /create index if not exists places_embedding_idx[\s\S]*?with \(lists = 100\);/,
    why: 'ivfflat is a pgvector C access method; not available in PGlite',
  },
];

export const skippedStatements = SKIPPED.map((s) => `${s.file}: ${s.why}`);

export function migrationFiles() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_[a-z0-9_]+\.sql$/.test(f)) // supabase CLI naming; skips dotfiles
    .sort();
}

/** Boot a fresh database with every migration applied. ~10s. */
export async function createDb() {
  const db = await PGlite.create({ extensions: { postgis, pgcrypto } });
  const FS = db.mod.FS;
  FS.writeFile(`${EXT_DIR}/vector.control`,
    "comment = 'marker test stub of pgvector'\ndefault_version = '0.0.0'\nrelocatable = true\nsuperuser = true\n");
  FS.writeFile(`${EXT_DIR}/vector--0.0.0.sql`, VECTOR_STUB);
  FS.writeFile(`${EXT_DIR}/pgtap.control`,
    "comment = 'marker test stub of pgTAP'\ndefault_version = '0.0.0'\nrelocatable = true\nsuperuser = true\n");
  FS.writeFile(`${EXT_DIR}/pgtap--0.0.0.sql`, PGTAP_STUB);

  await db.exec(SUPABASE_STUB);
  // Supabase's default search_path for its roles.
  await db.exec(`set search_path to "$user", public, extensions;`);

  for (const file of migrationFiles()) {
    let sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    for (const s of SKIPPED.filter((s) => s.file === file)) {
      if (!s.re.test(sql)) throw new Error(`harness skip pattern no longer matches ${file}`);
      sql = sql.replace(s.re, `-- [db-tests harness] skipped: ${s.why}`);
    }
    try {
      await db.exec(sql);
    } catch (e) {
      throw new Error(`migration ${file} failed: ${e.message}`
        + (e.position ? ` (at char ${e.position}: ${sql.slice(Math.max(0, e.position - 120), e.position + 60)})` : ''));
    }
  }
  return db;
}

let shared;
/** One database per test file (node --test runs each file in its own process). */
export function getDb() {
  shared ??= createDb();
  return shared;
}

// ------------------------------------------------------------- sessions
export const uid = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

/**
 * A handle on an open transaction. Every test runs inside one and it is always
 * rolled back, so tests are independent and order does not matter.
 */
class Tx {
  constructor(db) {
    this.db = db;
  }
  async q(sql, params = []) {
    return (await this.db.query(sql, params)).rows;
  }
  async one(sql, params = []) {
    const rows = await this.q(sql, params);
    return rows[0];
  }
  async val(sql, params = []) {
    const row = await this.one(sql, params);
    return row ? Object.values(row)[0] : undefined;
  }
  /** Run as the superuser migration/ETL session (bypasses RLS). */
  async asAdmin() {
    await this.db.exec(`reset role; select set_config('request.jwt.claims', '', true);`);
  }
  /** Run as the service role (the edge functions' key). */
  async asService() {
    await this.db.exec(`reset role; set local role service_role;`);
    await this.db.query(`select set_config('request.jwt.claims', $1, true)`,
      [JSON.stringify({ role: 'service_role' })]);
  }
  /** Run as a signed-in user. */
  async as(userId) {
    await this.db.exec(`reset role; set local role authenticated;`);
    await this.db.query(`select set_config('request.jwt.claims', $1, true)`,
      [JSON.stringify({ sub: userId, role: 'authenticated' })]);
  }
  /** Run as a signed-out client. */
  async asAnon() {
    await this.db.exec(`reset role; set local role anon;`);
    await this.db.query(`select set_config('request.jwt.claims', $1, true)`,
      [JSON.stringify({ role: 'anon' })]);
  }
  /** Assert that sql raises; returns the error. Uses a savepoint so the tx survives. */
  async rejects(sql, params = [], match) {
    await this.db.exec('savepoint t_rejects');
    let err;
    try {
      await this.db.query(sql, params);
    } catch (e) {
      err = e;
    }
    await this.db.exec('rollback to savepoint t_rejects');
    if (!err) throw new Error(`expected an error from: ${sql}`);
    if (match && !(match instanceof RegExp ? match.test(err.message) : err.message.includes(match))) {
      throw new Error(`expected error matching ${match}, got: ${err.message}`);
    }
    return err;
  }
}

/** Run fn inside a transaction that is always rolled back. */
export async function tx(fn) {
  const db = await getDb();
  await db.exec('begin');
  const t = new Tx(db);
  try {
    await t.asAdmin();
    return await fn(t);
  } finally {
    await db.exec('rollback');
  }
}

// --------------------------------------------------------------- seeding
/** Create auth users (the signup trigger creates their profiles). */
export async function seedUsers(t, ...ns) {
  await t.asAdmin();
  for (const n of ns) {
    await t.q(`insert into auth.users (id, email) values ($1, $2)`, [uid(n), `u${n}@test.local`]);
  }
  return ns.map(uid);
}

let placeSeq = 0;
/** Insert a course. Defaults put it near (37.70, -122.40). */
export async function seedPlace(t, opts = {}) {
  await t.asAdmin();
  placeSeq += 1;
  const slug = opts.slug ?? `course-${placeSeq}`;
  const row = await t.one(
    `insert into public.places (niche_id, slug, name, location, city, region, attrs, source)
     values ('golf', $1, $2, st_point($3, $4)::geography, $5, 'CA', $6::jsonb, 'manual')
     returning id`,
    [slug, opts.name ?? slug, opts.lng ?? -122.4, opts.lat ?? 37.7, opts.city ?? 'Testville',
      JSON.stringify(opts.attrs ?? {})],
  );
  return row.id;
}

/** Insert holes 1..n for a place; tee of hole k sits k*0.001 deg north of the place. */
export async function seedHoles(t, placeId, n = 3, { lat = 37.7, lng = -122.4 } = {}) {
  await t.asAdmin();
  const ids = [];
  for (let k = 1; k <= n; k++) {
    const r = await t.one(
      `insert into public.holes (place_id, number, par, handicap, length_yds, length_source,
                                 tee, green, tee_elev_m, green_elev_m)
       values ($1, $2, 4, $2, 380, 'osm_dist', st_point($3, $4)::geography,
               st_point($3, $5)::geography, 30, 16)
       returning id`,
      [placeId, k, lng, lat + k * 0.001, lat + k * 0.001 + 0.003],
    );
    ids.push(r.id);
  }
  return ids;
}

/** Give a place an active (or otherwise) subscription, as the Stripe webhook would. */
export async function seedSubscription(t, placeId, plan, { status = 'active', days = 30 } = {}) {
  await t.asAdmin();
  await t.q(
    `insert into public.course_subscriptions (place_id, plan, status, current_period_end)
     values ($1, $2, $3, now() + make_interval(days => $4))
     on conflict (place_id) do update set plan = excluded.plan, status = excluded.status,
       current_period_end = excluded.current_period_end`,
    [placeId, plan, status, days],
  );
}

export async function seedManager(t, placeId, userId, role = 'owner') {
  await t.asAdmin();
  await t.q(`insert into public.course_managers (place_id, user_id, role) values ($1, $2, $3)`,
    [placeId, userId, role]);
}
