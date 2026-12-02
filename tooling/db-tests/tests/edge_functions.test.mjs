// Edge functions, exercised in Node with a minimal Deno shim and a mocked
// fetch (Node 22 strips the TypeScript types on import). This checks request
// handling, Stripe signature verification and the R2 SigV4 signature — not the
// live Supabase/Stripe/R2 services, which are not reachable from here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { REPO } from '../harness.mjs';

const env = new Map();
const handlers = {};
let current;
globalThis.Deno = {
  env: { get: (k) => env.get(k) },
  serve: (h) => { handlers[current] = h; },
};
async function load(name) {
  current = name;
  await import(join(REPO, 'supabase', 'functions', name, 'index.ts'));
  return handlers[name];
}

let calls = [];
let responder = () => new Response('{}', { status: 200 });
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const call = { url, method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body };
  calls.push(call);
  return responder(call);
};

env.set('SUPABASE_URL', 'https://proj.supabase.test');
env.set('SUPABASE_SERVICE_ROLE_KEY', 'service-key');

const PLACE = '11111111-2222-3333-4444-555555555555';

function stripeHeader(body, secret, t = Math.floor(Date.now() / 1000)) {
  const sig = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${sig}`;
}

test('stripe-webhook: verifies signature + tolerance and upserts course_subscriptions', async () => {
  const handler = await load('stripe-webhook');
  env.set('STRIPE_WEBHOOK_SECRET', 'whsec_test');
  env.set('STRIPE_SECRET_KEY', 'sk_test');
  const sub = { id: 'sub_123', status: 'active', customer: 'cus_9', metadata: { place_id: PLACE, plan: 'pro' },
    items: { data: [{ current_period_end: 1893456000 }] } };
  responder = (c) => {
    if (c.url.startsWith('https://api.stripe.com/v1/subscriptions/sub_123')) return Response.json(sub);
    return new Response('[]', { status: 201 });
  };
  const body = JSON.stringify({ type: 'checkout.session.completed',
    data: { object: { object: 'checkout.session', subscription: 'sub_123' } } });
  const req = (b, h) => new Request('https://fn/stripe-webhook', { method: 'POST', body: b,
    headers: { 'stripe-signature': h } });

  calls = [];
  assert.equal((await handler(req(body, stripeHeader(body, 'wrong')))).status, 401);
  assert.equal((await handler(req(body, stripeHeader(body, 'whsec_test', 1000)))).status, 401, 'stale timestamp');
  assert.equal((await handler(req(body + ' ', stripeHeader(body, 'whsec_test')))).status, 401, 'tampered body');
  assert.equal(calls.length, 0);

  const res = await handler(req(body, stripeHeader(body, 'whsec_test')));
  assert.equal(res.status, 200, await res.clone().text());
  const upsert = calls.find((c) => c.url.includes('/rest/v1/course_subscriptions'));
  assert.equal(upsert.method, 'POST');
  assert.equal(upsert.headers.get('authorization'), 'Bearer service-key');
  assert.match(upsert.headers.get('prefer'), /merge-duplicates/);
  assert.deepEqual(JSON.parse(upsert.body), { place_id: PLACE, plan: 'pro', status: 'active',
    current_period_end: new Date(1893456000 * 1000).toISOString(), stripe_customer_id: 'cus_9',
    stripe_subscription_id: 'sub_123' });

  // deleted for a DIFFERENT (older) subscription than the one on file: ignored
  calls = [];
  const old = { ...sub, id: 'sub_old', status: 'canceled' };
  responder = (c) => {
    if (c.url.startsWith('https://api.stripe.com/v1/subscriptions/sub_old')) return Response.json(old);
    if (c.method === 'GET') return Response.json([{ stripe_subscription_id: 'sub_123' }]);
    return new Response('', { status: 201 });
  };
  const del = JSON.stringify({ type: 'customer.subscription.deleted', data: { object: old } });
  const r2 = await handler(req(del, stripeHeader(del, 'whsec_test')));
  assert.equal(r2.status, 200);
  assert.ok(!calls.some((c) => c.method === 'POST'), 'stale cancel must not overwrite');

  // unhandled event types and bad metadata are acknowledged without writes
  calls = [];
  const other = JSON.stringify({ type: 'invoice.paid', data: { object: {} } });
  assert.equal((await handler(req(other, stripeHeader(other, 'whsec_test')))).status, 200);
  assert.equal(calls.length, 0);
});

test('track-embed: hashes ip+salt+day and calls the service-role RPC', async () => {
  const handler = await load('track-embed');
  env.set('EMBED_HASH_SALT', 'pepper');
  calls = [];
  responder = () => Response.json(true);
  const res = await handler(new Request('https://fn/track-embed', { method: 'POST',
    body: JSON.stringify({ slug: 'pebble-beach' }), headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } }));
  assert.deepEqual(await res.json(), { counted: true });
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const day = new Date().toISOString().slice(0, 10);
  const expected = createHash('sha256').update('203.0.113.9' + 'pepper' + day).digest('hex');
  assert.equal(calls[0].url, 'https://proj.supabase.test/rest/v1/rpc/track_embed_view');
  assert.deepEqual(JSON.parse(calls[0].body), { slug: 'pebble-beach', visitor_hash: expected });
  assert.ok(!calls[0].body.includes('203.0.113.9'), 'raw IP never leaves the function');

  const bad = await handler(new Request('https://fn/track-embed', { method: 'POST',
    body: JSON.stringify({ slug: '../../etc' }) }));
  assert.equal(bad.status, 400);
  assert.equal((await handler(new Request('https://fn/track-embed', { method: 'OPTIONS' }))).status, 204);
});

test('moderate-photo: admin allow-list, approve copies to R2 with a valid SigV4 signature', async () => {
  const handler = await load('moderate-photo');
  const ADMIN = 'aaaaaaaa-0000-0000-0000-000000000001';
  const PHOTO = 'bbbbbbbb-0000-0000-0000-000000000002';
  env.set('ADMIN_USER_IDS', ` ${ADMIN} ,other`);
  env.set('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
  env.set('R2_SECRET_ACCESS_KEY', 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY');
  env.set('R2_PUBLIC_BASE', 'https://tiles.example/');
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  let caller = ADMIN;
  responder = (c) => {
    if (c.url.endsWith('/auth/v1/user')) return Response.json({ id: caller });
    if (c.url.includes('/rest/v1/course_photos?id=eq.') && c.method === 'GET') {
      return Response.json([{ id: PHOTO, storage_path: `${ADMIN}/x.jpg`, status: 'pending' }]);
    }
    if (c.url.includes('/storage/v1/object/course-photos/')) return new Response(jpeg);
    return new Response('[]', { status: 200 });
  };
  const req = (b) => new Request('https://fn/moderate-photo', { method: 'POST', body: JSON.stringify(b),
    headers: { authorization: 'Bearer user-jwt' } });

  caller = 'cccccccc-0000-0000-0000-000000000003';
  calls = [];
  assert.equal((await handler(req({ photo_id: PHOTO, action: 'approve' }))).status, 403);
  assert.equal(calls.length, 1, 'non-admin stops after the auth check');

  caller = ADMIN;
  assert.equal((await handler(req({ photo_id: 'nope', action: 'approve' }))).status, 400);

  calls = [];
  const res = await handler(req({ photo_id: PHOTO, action: 'approve' }));
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).public_url, `https://tiles.example/ugc/${PHOTO}.jpg`);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.url, `https://e28dc8077789e1afed9a0fe016f676e5.r2.cloudflarestorage.com/marker-tiles/ugc/${PHOTO}.jpg`);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.deepEqual(JSON.parse(patch.body), { status: 'approved', public_url: `https://tiles.example/ugc/${PHOTO}.jpg` });
  assert.ok(calls.indexOf(put) < calls.indexOf(patch), 'R2 upload happens before the status flip');

  // Independent check of the SigV4 signature with AWS's own signer, if hoisted.
  let SignatureV4, Sha256;
  try {
    const require = createRequire(join(REPO, 'package.json'));
    ({ SignatureV4 } = require('@smithy/signature-v4'));
    // Node-crypto checksum in the shape the smithy signer expects.
    Sha256 = class {
      constructor(secret) { this.h = secret ? createHmac('sha256', secret) : createHash('sha256'); }
      update(d) { this.h.update(typeof d === 'string' ? d : Buffer.from(d)); }
      async digest() { return new Uint8Array(this.h.digest()); }
    };
  } catch { /* not installed: skip the cross-check */ }
  if (SignatureV4 && Sha256) {
    const amz = put.headers.get('x-amz-date');
    const when = new Date(`${amz.slice(0, 4)}-${amz.slice(4, 6)}-${amz.slice(6, 8)}T${amz.slice(9, 11)}:${amz.slice(11, 13)}:${amz.slice(13, 15)}Z`);
    const signer = new SignatureV4({ service: 's3', region: 'auto', sha256: Sha256, uriEscapePath: false,
      credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' } });
    const u = new URL(put.url);
    const signed = await signer.sign({ method: 'PUT', protocol: 'https:', hostname: u.hostname, path: u.pathname,
      headers: { host: u.hostname, 'x-amz-content-sha256': put.headers.get('x-amz-content-sha256'), 'x-amz-date': amz },
      body: jpeg }, { signingDate: when, unsignableHeaders: new Set(), signableHeaders: new Set(['host', 'x-amz-content-sha256', 'x-amz-date']) });
    const sig = (h) => /Signature=([0-9a-f]+)/.exec(h)[1];
    assert.equal(sig(put.headers.get('authorization')), sig(signed.headers.authorization));
  } else {
    console.log('# @smithy/signature-v4 not resolvable; SigV4 cross-check skipped');
  }

  // reject
  calls = [];
  const rej = await handler(req({ photo_id: PHOTO, action: 'reject', reason: 'blurry' }));
  assert.equal(rej.status, 200);
  assert.deepEqual(JSON.parse(calls.find((c) => c.method === 'PATCH').body),
    { status: 'rejected', reject_reason: 'blurry' });
  assert.ok(!calls.some((c) => c.method === 'PUT'));
});
