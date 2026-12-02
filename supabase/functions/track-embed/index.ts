// Anonymous embed-view counter for the course embed page (contract §4.10).
// POST { slug } -> increments course_events(kind 'embed_view') at most once per
// visitor per course per UTC day. The visitor key is
//   sha256(ip + EMBED_HASH_SALT + YYYY-MM-DD)
// computed here; only the hex digest reaches the database (private ledger via
// the service-role-only RPC track_embed_view). No IP is ever stored, and the
// daily salt-in-the-hash means digests cannot be linked across days.
// Deploy: supabase functions deploy track-embed --no-verify-jwt
// Secrets: EMBED_HASH_SALT. SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are injected.

const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const salt = Deno.env.get("EMBED_HASH_SALT");
  if (!salt) return json({ error: "not_configured" }, 500);

  // deno-lint-ignore no-explicit-any
  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const slug = typeof body?.slug === "string" ? body.slug.trim().toLowerCase() : "";
  if (!SLUG.test(slug)) return json({ error: "invalid_slug" }, 400);

  const ip = req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ?? "";
  if (!ip) return json({ counted: false });

  const day = new Date().toISOString().slice(0, 10);
  const visitorHash = await sha256Hex(ip + salt + day);

  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const res = await fetch(`${url}/rest/v1/rpc/track_embed_view`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ slug, visitor_hash: visitorHash }),
  });
  if (!res.ok) {
    const text = await res.text();
    if (text.includes("not_found")) return json({ error: "not_found" }, 404);
    return json({ error: "track_failed" }, 500);
  }
  return json({ counted: (await res.json()) === true });
});
