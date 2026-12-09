// Stripe webhook -> server-side course_subscriptions table (contract §4.10).
// The ONLY writer of course_subscriptions; mirrors revenuecat-webhook.
// Deploy: supabase functions deploy stripe-webhook --no-verify-jwt
// Secrets: STRIPE_WEBHOOK_SECRET (whsec_..., from the Stripe dashboard endpoint),
// STRIPE_SECRET_KEY (to re-fetch the subscription), plus the project's service
// key (SUPABASE_SERVICE_ROLE_KEY is injected automatically).
//
// Checkout must create the subscription with metadata
//   { place_id: <places.id uuid>, plan: "tour" | "pro" }
// (subscription_data.metadata on the Checkout Session). Events without valid
// metadata are acknowledged and ignored.
//
// Ordering: Stripe does not guarantee delivery order, so every handled event
// re-fetches the subscription from the Stripe API and writes ITS current state —
// an old "updated" arriving late cannot roll a cancellation back.

const TOLERANCE_S = 300;
const HANDLED = [
  "checkout.session.completed",
  "customer.subscription.updated",
  "customer.subscription.deleted",
];

const enc = new TextEncoder();

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Stripe-Signature: t=<unix>,v1=<hex hmac>[,v1=...][,v0=...] over "<t>.<raw body>". */
async function verifyStripeSignature(raw: string, header: string | null, secret: string): Promise<boolean> {
  if (!header) return false;
  let t = "";
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") v1.push(v);
  }
  if (!/^\d+$/.test(t) || v1.length === 0) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(t)) > TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${raw}`)));
  return v1.some((sig) => timingSafeEqual(sig, expected));
}

// deno-lint-ignore no-explicit-any
type StripeSub = any;

function mapStatus(s: string): "active" | "past_due" | "canceled" {
  if (s === "active" || s === "trialing") return "active";
  if (s === "past_due" || s === "unpaid" || s === "incomplete") return "past_due";
  return "canceled"; // canceled, incomplete_expired, paused, anything new
}

function periodEnd(sub: StripeSub): string | null {
  // Older API versions: sub.current_period_end. 2025+ versions moved it onto items.
  const ts = sub?.current_period_end ?? sub?.items?.data?.[0]?.current_period_end;
  return typeof ts === "number" ? new Date(ts * 1000).toISOString() : null;
}

async function fetchSubscription(id: string): Promise<StripeSub | null> {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) return null;
  const res = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`stripe fetch ${res.status}`);
  return await res.json();
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!secret) return new Response("not configured", { status: 500 });

  const raw = await req.text(); // the signature covers the exact bytes
  if (!(await verifyStripeSignature(raw, req.headers.get("stripe-signature"), secret))) {
    return new Response("unauthorized", { status: 401 });
  }

  // deno-lint-ignore no-explicit-any
  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response("bad json", { status: 400 });
  }
  if (!HANDLED.includes(event?.type)) return new Response("noop", { status: 200 });

  const obj = event.data?.object ?? {};
  const subId: string | undefined =
    event.type === "checkout.session.completed" ? obj.subscription : obj.id;
  if (typeof subId !== "string" || !subId.startsWith("sub_")) {
    return new Response("ignored", { status: 200 }); // e.g. a one-off payment session
  }

  let sub: StripeSub;
  try {
    // Authoritative current state; falls back to the event payload only when no
    // API key is configured (and a checkout session carries no subscription body).
    sub = (await fetchSubscription(subId)) ?? (event.type === "checkout.session.completed" ? null : obj);
  } catch (_e) {
    return new Response("stripe unavailable", { status: 502 }); // Stripe retries
  }
  if (!sub) return new Response("cannot resolve subscription", { status: 500 });

  const placeId: unknown = sub.metadata?.place_id;
  const plan: unknown = sub.metadata?.plan;
  if (typeof placeId !== "string" || !/^[0-9a-f-]{36}$/.test(placeId) ||
      (plan !== "tour" && plan !== "pro")) {
    return new Response("ignored", { status: 200 });
  }

  const status = event.type === "customer.subscription.deleted"
    ? "canceled"
    : mapStatus(String(sub.status ?? ""));
  const thisSubId: string = sub.id ?? subId;

  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // A course that cancelled subscription A and then bought B must not be
  // downgraded when A's final "deleted"/"past_due" event lands later: a
  // non-active state only applies to the subscription currently on file.
  if (status !== "active") {
    const cur = await fetch(
      `${url}/rest/v1/course_subscriptions?place_id=eq.${placeId}&select=stripe_subscription_id`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } },
    );
    if (!cur.ok) return new Response("lookup failed", { status: 500 });
    const [row] = await cur.json();
    if (row?.stripe_subscription_id && row.stripe_subscription_id !== thisSubId) {
      return new Response("stale subscription ignored", { status: 200 });
    }
  }
  const res = await fetch(`${url}/rest/v1/course_subscriptions?on_conflict=place_id`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify({
      place_id: placeId,
      plan,
      status,
      current_period_end: periodEnd(sub),
      stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null,
      stripe_subscription_id: thisSubId,
    }),
  });
  return new Response(res.ok ? "ok" : "upsert failed", { status: res.ok ? 200 : 500 });
});
