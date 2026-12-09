import type { PlaceRow } from "../types.js";
import type { V2Args } from "./args.js";
import { DATA, selectCourses, writeJson } from "./course.js";
import { USER_AGENT, sleep } from "./http.js";

/**
 * `etl booking-detect` → data/booking/{slug}.json (contract §4.7).
 *
 * Fetches attrs.website (the homepage) plus up to 3 same-site pages whose
 * link text or href looks like a tee-time/booking page, then looks for known
 * booking-engine signatures in every href/src/script URL on those pages.
 * Output: [{channel, url, source:'detected', detectedAt}], one row per
 * channel (the contract's unique(place_id, channel)). `course_site` is always
 * included when a website exists: its url is the on-site booking page when we
 * found one, else the homepage. We only ever LINK OUT — never book.
 */

export type BookingChannel =
  | "golfnow"
  | "supreme_golf"
  | "teeitup"
  | "foreup"
  | "chronogolf"
  | "lightspeed"
  | "ezlinks"
  | "course_site";

export interface BookingRow {
  channel: BookingChannel;
  url: string;
  source: "detected";
  detectedAt: string;
}

/** Host/URL signatures per engine. Order matters only for reporting. */
const SIGNATURES: { channel: Exclude<BookingChannel, "course_site">; re: RegExp }[] = [
  { channel: "golfnow", re: /https?:\/\/(?:[\w-]+\.)*golfnow\.com\/[^\s"'<>)]*/i },
  { channel: "supreme_golf", re: /https?:\/\/(?:[\w-]+\.)*supremegolf\.com\/[^\s"'<>)]*/i },
  { channel: "teeitup", re: /https?:\/\/(?:[\w-]+\.)*teeitup\.(?:com|golf)\/?[^\s"'<>)]*/i },
  { channel: "foreup", re: /https?:\/\/(?:[\w-]+\.)*foreupsoftware\.com\/[^\s"'<>)]*/i },
  { channel: "chronogolf", re: /https?:\/\/(?:[\w-]+\.)*chronogolf\.(?:com|ca)\/[^\s"'<>)]*/i },
  // Lightspeed Golf is Chronogolf's successor brand; its booking widgets live on lightspeed hosts.
  { channel: "lightspeed", re: /https?:\/\/(?:[\w-]+\.)*(?:lightspeedgolf\.com|golf\.lightspeedapp\.com|lightspeedhq\.com\/golf)\/?[^\s"'<>)]*/i },
  { channel: "ezlinks", re: /https?:\/\/(?:[\w-]+\.)*ezlinks(?:golf)?\.com\/?[^\s"'<>)]*/i },
];

const BOOKING_HINT = /tee[\s_-]?times?|book(?:ing)?[\s_-]?(?:now|online|a[\s_-]?tee)?|reserv/i;
/** Booking-ish links that are about something other than tee times. */
const NOT_TEE_TIMES = /event|outing|wedding|banquet|lesson|academy|room|stay|hotel|lodg|dining|restaurant|spa|membership|gift/i;

/** Higher = more likely a tee-time page. */
function hintScore(text: string, href: string): number {
  const s = `${text} ${href}`;
  if (NOT_TEE_TIMES.test(s)) return 0;
  if (/tee[\s_-]?times?/i.test(s)) return 3;
  if (/book[\s_-]?(?:now|online|a[\s_-]?tee)/i.test(s)) return 2;
  return BOOKING_HINT.test(s) ? 1 : 0;
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&#47;/g, "/").replace(/\\\//g, "/");
}

async function getPage(url: string): Promise<{ url: string; html: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("html") && !ct.includes("text")) return null;
    const html = (await res.text()).slice(0, 2_000_000);
    return { url: res.url || url, html: decodeEntities(html) };
  } catch {
    return null;
  }
}

function links(html: string, base: string): { href: string; text: string }[] {
  const out: { href: string; text: string }[] = [];
  const re = /<a\b[^>]*?href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (let m; (m = re.exec(html)); ) {
    try {
      const href = new URL(m[1]!.trim(), base).toString();
      const text = m[2]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
      out.push({ href, text });
    } catch {
      /* bad URL */
    }
  }
  return out;
}

const sameSite = (a: string, b: string) => {
  const host = (u: string) => new URL(u).hostname.replace(/^www\./, "");
  try {
    return host(a) === host(b);
  } catch {
    return false;
  }
};

export async function detectBooking(website: string): Promise<{ rows: BookingRow[]; pagesFetched: string[] }> {
  const detectedAt = new Date().toISOString();
  const home = await getPage(website);
  const pages: { url: string; html: string }[] = [];
  if (home) pages.push(home);
  let bookingPage: string | null = null;
  if (home) {
    const candidates = links(home.html, home.url)
      .filter((l) => sameSite(l.href, home.url))
      .map((l) => ({ href: l.href.replace(/\/$/, ""), score: hintScore(l.text, new URL(l.href).pathname) }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((c) => c.href);
    const uniq = [...new Set(candidates)].filter((u) => u !== home.url.replace(/\/$/, "")).slice(0, 3);
    bookingPage = uniq[0] ?? null;
    for (const u of uniq) {
      await sleep(500);
      const p = await getPage(u);
      if (p) pages.push(p);
    }
  }

  const found = new Map<BookingChannel, string>();
  for (const p of pages) {
    // prefer anchors (a deep link the golfer can click), then any URL in the page (iframes/scripts)
    const anchors = links(p.html, p.url).map((l) => l.href);
    for (const sig of SIGNATURES) {
      if (found.has(sig.channel)) continue;
      const a = anchors.find((h) => sig.re.test(h));
      const any = a ?? p.html.match(sig.re)?.[0];
      if (any) found.set(sig.channel, any.replace(/[\\,;.]+$/, ""));
    }
  }
  const rows: BookingRow[] = [...found.entries()].map(([channel, url]) => ({ channel, url, source: "detected", detectedAt }));
  rows.push({ channel: "course_site", url: bookingPage ?? home?.url ?? website, source: "detected", detectedAt });
  return { rows, pagesFetched: pages.map((p) => p.url) };
}

export async function bookingDetect(args: V2Args): Promise<void> {
  const rows: PlaceRow[] = await selectCourses(args);
  for (const row of rows) {
    const site = row.attrs.website;
    if (!site) {
      if (!args.all) console.log(`booking-detect ${row.slug}: no attrs.website — nothing to detect`);
      continue;
    }
    const { rows: out, pagesFetched } = await detectBooking(site);
    await writeJson(`${DATA}booking/${row.slug}.json`, out, true);
    console.log(
      `booking-detect ${row.slug}: ${out.map((r) => r.channel).join(", ")} (pages: ${pagesFetched.join(" | ") || "homepage unreachable"})`,
    );
    for (const r of out) console.log(`  ${r.channel}: ${r.url}`);
    if (args.all) await sleep(1_000);
  }
}
