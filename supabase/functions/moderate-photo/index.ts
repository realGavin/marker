// Golfer-photo moderation (contract §4.3). Admin-only.
// POST { photo_id: uuid, action: "approve" | "reject", reason?: string }
//   approve: download the pending object from the private Storage bucket
//            `course-photos`, upload it to R2 at ugc/{photo_id}.jpg (S3 API,
//            SigV4), then set public_url + status='approved'. The DB trigger
//            adds the hole view and the reward.
//   reject:  status='rejected', reject_reason=reason.
// Deploy: supabase functions deploy moderate-photo   (JWT verification ON)
// Secrets: ADMIN_USER_IDS (comma-separated auth user ids), R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY, R2_PUBLIC_BASE (tile worker origin that serves /ugc/),
// optional R2_ENDPOINT / R2_BUCKET (default: the marker-tiles bucket used by
// tooling/etl). SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are injected.

const R2_DEFAULT_ENDPOINT = "https://e28dc8077789e1afed9a0fe016f676e5.r2.cloudflarestorage.com";
const R2_DEFAULT_BUCKET = "marker-tiles";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const enc = new TextEncoder();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(data: Uint8Array | string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data));
}
async function hmac(key: Uint8Array | ArrayBuffer, msg: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return await crypto.subtle.sign("HMAC", k, enc.encode(msg));
}

/** PUT an object to R2 with AWS Signature V4 (region "auto", service "s3"). */
async function r2Put(objectKey: string, body: Uint8Array, contentType: string): Promise<Response> {
  const endpoint = new URL(Deno.env.get("R2_ENDPOINT") ?? R2_DEFAULT_ENDPOINT);
  const bucket = Deno.env.get("R2_BUCKET") ?? R2_DEFAULT_BUCKET;
  const accessKey = Deno.env.get("R2_ACCESS_KEY_ID")!;
  const secretKey = Deno.env.get("R2_SECRET_ACCESS_KEY")!;

  const path = "/" + [bucket, ...objectKey.split("/")].map(encodeURIComponent).join("/");
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ""); // YYYYMMDDTHHMMSSZ
  const date = amzDate.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const payloadHash = await sha256Hex(body);
  const host = endpoint.host;

  const canonical = [
    "PUT", path, "",
    `host:${host}`, `x-amz-content-sha256:${payloadHash}`, `x-amz-date:${amzDate}`, "",
    "host;x-amz-content-sha256;x-amz-date",
    payloadHash,
  ].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonical)].join("\n");
  let k = await hmac(enc.encode(`AWS4${secretKey}`), date);
  k = await hmac(k, "auto");
  k = await hmac(k, "s3");
  k = await hmac(k, "aws4_request");
  const signature = hex(await hmac(k, toSign));

  return await fetch(`${endpoint.origin}${path}`, {
    method: "PUT",
    headers: {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, ` +
        `SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}`,
      "Content-Type": contentType,
      // ugc/{id}.jpg never changes content (new photo = new id).
      "Cache-Control": "public, max-age=31536000, immutable",
    },
    body,
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const SB_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admins = (Deno.env.get("ADMIN_USER_IDS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);

  // Who is calling? Verify the JWT with Auth, then check the allow-list.
  const jwt = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return json({ error: "unauthorized" }, 401);
  const userRes = await fetch(`${SB_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${jwt}` },
  });
  if (!userRes.ok) return json({ error: "unauthorized" }, 401);
  const user = await userRes.json();
  if (!user?.id || !admins.includes(user.id)) return json({ error: "forbidden" }, 403);

  // deno-lint-ignore no-explicit-any
  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const photoId = String(body?.photo_id ?? "");
  const action = body?.action;
  if (!UUID.test(photoId) || (action !== "approve" && action !== "reject")) {
    return json({ error: "invalid_request" }, 400);
  }

  const rest = (path: string, init: RequestInit = {}) =>
    fetch(`${SB_URL}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
        ...(init.headers ?? {}),
      },
    });

  const found = await rest(`course_photos?id=eq.${photoId}&select=id,storage_path,status`);
  if (!found.ok) return json({ error: "lookup_failed" }, 500);
  const [photo] = await found.json();
  if (!photo) return json({ error: "not_found" }, 404);

  if (action === "reject") {
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 300) : null;
    const upd = await rest(`course_photos?id=eq.${photoId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "rejected", reject_reason: reason }),
    });
    return upd.ok ? json({ ok: true, status: "rejected" }) : json({ error: "update_failed" }, 500);
  }

  const publicBase = Deno.env.get("R2_PUBLIC_BASE");
  if (!publicBase || !Deno.env.get("R2_ACCESS_KEY_ID") || !Deno.env.get("R2_SECRET_ACCESS_KEY")) {
    return json({ error: "r2_not_configured" }, 500);
  }

  // Service-key download from the private bucket.
  const objPath = String(photo.storage_path).split("/").map(encodeURIComponent).join("/");
  const dl = await fetch(`${SB_URL}/storage/v1/object/course-photos/${objPath}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  if (!dl.ok) return json({ error: "download_failed" }, 502);
  const bytes = new Uint8Array(await dl.arrayBuffer());
  // JPEG magic number: the bucket only accepts image/jpeg, but the MIME type is
  // client-declared, so check the bytes before publishing them on a CDN.
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return json({ error: "not_a_jpeg" }, 422);
  }

  const put = await r2Put(`ugc/${photoId}.jpg`, bytes, "image/jpeg");
  if (!put.ok) return json({ error: "r2_upload_failed", status: put.status }, 502);

  const publicUrl = `${publicBase.replace(/\/+$/, "")}/ugc/${photoId}.jpg`;
  const upd = await rest(`course_photos?id=eq.${photoId}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "approved", public_url: publicUrl }),
  });
  return upd.ok
    ? json({ ok: true, status: "approved", public_url: publicUrl })
    : json({ error: "update_failed" }, 500);
});
