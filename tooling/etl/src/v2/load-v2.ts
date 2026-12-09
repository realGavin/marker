import { readdir, readFile, stat } from "node:fs/promises";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlaceRow } from "../types.js";
import type { V2Args } from "./args.js";
import { DATA, exists, readJson, selectCourses } from "./course.js";
import { readHoles, type HolesFile } from "./holes-v2.js";
import { greennessPath, type GreennessFile } from "./greenness.js";
import type { BookingRow } from "./booking-detect.js";
import { sceneDir } from "./scene.js";
import { placeIds, requireServiceClient } from "./supabase.js";
import { BUCKET, r2Client } from "../photos-upload.js";

/**
 * `etl load-v2` — push one or more courses' V2 artefacts:
 *   DB (supabase-js, service role): holes, hole_tees, tee_sets, course_greenness,
 *     booking_channels (detected rows only; never overwrites a manager/partner
 *     row), places.attrs.dna (merged into the existing attrs), and hole_views
 *     rows for AI renders when data/views/{slug}/rows.json exists.
 *   R2 (photos-upload.ts's S3 client): data/scenes/{slug}/* → scenes/{slug}/,
 *     data/views/{slug}/*.jpg → views/{slug}/.
 * The course row itself must already be in public.places (`etl load`).
 * holes upsert on (place_id, number) and hole_tees on (hole_id, name) — never
 * delete-and-reinsert, because course_photos.hole_id / hole_views.hole_id
 * reference holes.id. Only a hole whose number vanished from the source is
 * deleted, with a warning.
 * --dry-run prints everything it would write and touches nothing (no env needed).
 */

const ewktPoint = (lat: number, lng: number) => `SRID=4326;POINT(${lng} ${lat})`;
const ewktLine = (path: [number, number][]) => `SRID=4326;LINESTRING(${path.map(([lng, lat]) => `${lng} ${lat}`).join(",")})`;

interface ViewRow {
  hole: number | null;
  kind: "tee_ahead" | "tee_left" | "tee_right" | "overview";
  source: "ai_render";
  file: string;
  assetPath: string;
  model: string | null;
}

interface Plan {
  row: PlaceRow;
  holes: HolesFile | null;
  greenness: GreennessFile | null;
  booking: BookingRow[] | null;
  views: ViewRow[] | null;
  r2: { key: string; file: string; contentType: string; cacheControl: string; bytes: number }[];
}

const CT: Record<string, string> = { json: "application/json", png: "image/png", jpg: "image/jpeg" };

async function plan(row: PlaceRow): Promise<Plan> {
  const holes = await readHoles(row.slug);
  const greenness = (await exists(greennessPath(row.slug))) ? await readJson<GreennessFile>(greennessPath(row.slug)) : null;
  const bookingFile = `${DATA}booking/${row.slug}.json`;
  const booking = (await exists(bookingFile)) ? await readJson<BookingRow[]>(bookingFile) : null;
  const viewsDir = `${DATA}views/${row.slug}/`;
  const views = (await exists(viewsDir + "rows.json")) ? await readJson<ViewRow[]>(viewsDir + "rows.json") : null;
  const r2: Plan["r2"] = [];
  for (const [dir, prefix] of [
    [sceneDir(row.slug), `scenes/${row.slug}/`],
    [viewsDir, `views/${row.slug}/`],
  ] as const) {
    if (!(await exists(dir))) continue;
    for (const f of (await readdir(dir)).sort()) {
      const ext = f.split(".").pop() ?? "";
      if (!CT[ext] || f === "rows.json") continue;
      r2.push({
        key: prefix + f,
        file: dir + f,
        contentType: CT[ext]!,
        // §2: mutable manifests 1 h; images are re-rendered under the same name, so 1 day rather than immutable
        cacheControl: ext === "json" ? "public, max-age=3600" : "public, max-age=86400",
        bytes: (await stat(dir + f)).size,
      });
    }
  }
  return { row, holes, greenness, booking, views, r2 };
}

function holeRows(placeId: string, hf: HolesFile) {
  return hf.holes.map((h) => ({
    place_id: placeId,
    number: h.number,
    par: h.par,
    handicap: h.handicap,
    length_yds: h.lengthYds,
    length_source: h.lengthSource,
    tee: ewktPoint(h.tee.lat, h.tee.lng),
    green: ewktPoint(h.green.lat, h.green.lng),
    path: ewktLine(h.path),
    tee_elev_m: h.teeElevM,
    green_elev_m: h.greenElevM,
    source: "osm",
    source_ref: h.osmRef,
    updated_at: new Date().toISOString(),
  }));
}

function printPlan(p: Plan): void {
  const slug = p.row.slug;
  console.log(`\nload-v2 --dry-run ${slug}`);
  if (p.holes) {
    const rows = holeRows("<place_id>", p.holes);
    const tees = p.holes.holes.reduce((s, h) => s + h.tees.length, 0);
    console.log(`  holes: upsert ${rows.length} rows on (place_id, number); e.g. ${JSON.stringify({ ...rows[0], path: rows[0]!.path.slice(0, 60) + "…" })}`);
    console.log(`  hole_tees: upsert ${tees} rows on (hole_id, name)`);
    console.log(`  tee_sets: upsert ${p.holes.teeSets.length} rows on (place_id, name) ${JSON.stringify(p.holes.teeSets.map((t) => [t.name, t.totalYds]))}`);
  } else console.log("  holes: none (run holes-v2)");
  if (p.row.attrs.dna) console.log(`  places.attrs.dna: ${JSON.stringify(p.row.attrs.dna)}`);
  else console.log("  places.attrs.dna: none (run dna)");
  if (p.greenness)
    console.log(
      `  course_greenness: upsert ${p.greenness.observations.length} rows on (place_id, observed_on): ` +
        p.greenness.observations.map((o) => `${o.observedOn}=${o.ndvi}/${o.status}`).join(", "),
    );
  if (p.booking) console.log(`  booking_channels: upsert ${p.booking.length} detected rows: ${p.booking.map((b) => `${b.channel} ${b.url}`).join(" | ")}`);
  if (p.views) console.log(`  hole_views: replace ai_render rows with ${p.views.length}`);
  for (const o of p.r2) console.log(`  R2 put ${BUCKET}/${o.key} (${o.contentType}, ${(o.bytes / 1024).toFixed(0)} KiB, ${o.cacheControl})`);
}

async function loadDb(db: SupabaseClient, placeId: string, p: Plan): Promise<void> {
  const slug = p.row.slug;
  if (p.holes) {
    const { data, error } = await db.from("holes").upsert(holeRows(placeId, p.holes), { onConflict: "place_id,number" }).select("id, number");
    if (error) throw new Error(`holes: ${error.message}`);
    const idByNumber = new Map((data ?? []).map((r) => [r.number as number, r.id as string]));
    const tees = p.holes.holes.flatMap((h) =>
      h.tees.map((t) => ({
        hole_id: idByNumber.get(h.number)!,
        name: t.name,
        color: t.color,
        yards: t.yards,
        position: ewktPoint(t.lat, t.lng),
        source: "osm",
      })),
    );
    if (tees.length) {
      const r = await db.from("hole_tees").upsert(tees, { onConflict: "hole_id,name" });
      if (r.error) throw new Error(`hole_tees: ${r.error.message}`);
    }
    if (p.holes.teeSets.length) {
      const r = await db.from("tee_sets").upsert(
        p.holes.teeSets.map((t) => ({ place_id: placeId, name: t.name, color: t.color, total_yds: t.totalYds, rating: null, slope: null, source: "osm" })),
        { onConflict: "place_id,name" },
      );
      if (r.error) throw new Error(`tee_sets: ${r.error.message}`);
    }
    // holes are upserted in place (ids stay stable for course_photos / hole_views);
    // only a hole number that no longer exists in the source is deleted, loudly.
    const { data: all } = await db.from("holes").select("id, number").eq("place_id", placeId);
    const stale = (all ?? []).filter((r) => !p.holes!.holes.some((h) => h.number === (r.number as number)));
    if (stale.length) {
      console.warn(`load-v2 ${slug}: WARNING deleting ${stale.length} hole(s) no longer in the source: #${stale.map((r) => r.number).join(", #")}`);
      const del = await db.from("holes").delete().in("id", stale.map((r) => r.id as string));
      if (del.error) throw new Error(`holes delete: ${del.error.message}`);
    }
    console.log(`load-v2 ${slug}: ${data?.length ?? 0} holes, ${tees.length} tees, ${p.holes.teeSets.length} tee sets`);
  }
  if (p.row.attrs.dna) {
    const { data, error } = await db.from("places").select("attrs").eq("id", placeId).single();
    if (error) throw new Error(`places attrs read: ${error.message}`);
    const attrs = { ...((data?.attrs as Record<string, unknown>) ?? {}), dna: p.row.attrs.dna };
    const r = await db.from("places").update({ attrs }).eq("id", placeId);
    if (r.error) throw new Error(`places attrs.dna: ${r.error.message}`);
    console.log(`load-v2 ${slug}: attrs.dna written`);
  }
  if (p.greenness?.observations.length) {
    const r = await db.from("course_greenness").upsert(
      p.greenness.observations.map((o) => ({
        place_id: placeId,
        observed_on: o.observedOn,
        ndvi: o.ndvi,
        status: o.status,
        cloud_pct: o.cloudPct,
        source: "sentinel-2-l2a",
      })),
      { onConflict: "place_id,observed_on" },
    );
    if (r.error) throw new Error(`course_greenness: ${r.error.message}`);
    console.log(`load-v2 ${slug}: ${p.greenness.observations.length} greenness observations`);
  }
  if (p.booking?.length) {
    const { data: existing, error } = await db.from("booking_channels").select("channel, source").eq("place_id", placeId);
    if (error) throw new Error(`booking_channels read: ${error.message}`);
    const owned = new Set((existing ?? []).filter((r) => r.source !== "detected").map((r) => r.channel as string));
    const rows = p.booking
      .filter((b) => !owned.has(b.channel))
      .map((b) => ({ place_id: placeId, channel: b.channel, url: b.url, source: "detected", detected_at: b.detectedAt }));
    if (rows.length) {
      const r = await db.from("booking_channels").upsert(rows, { onConflict: "place_id,channel" });
      if (r.error) throw new Error(`booking_channels: ${r.error.message}`);
    }
    console.log(`load-v2 ${slug}: ${rows.length} booking channels (${owned.size} manager/partner rows left alone)`);
  }
  if (p.views?.length) {
    const { data: hs } = await db.from("holes").select("id, number").eq("place_id", placeId);
    const idByNumber = new Map((hs ?? []).map((r) => [r.number as number, r.id as string]));
    const base = (process.env.MARKER_TILE_BASE ?? process.env.EXPO_PUBLIC_TILE_BASE ?? "").replace(/\/$/, "");
    const del = await db.from("hole_views").delete().eq("place_id", placeId).eq("source", "ai_render");
    if (del.error) throw new Error(`hole_views delete: ${del.error.message}`);
    const rows = p.views
      // hole_views check: hole_id is null exactly when kind = 'overview'
      .filter((v) => (v.kind === "overview" ? v.hole == null : v.hole != null && idByNumber.has(v.hole)))
      .map((v) => ({
        place_id: placeId,
        hole_id: v.hole == null ? null : idByNumber.get(v.hole)!,
        kind: v.kind,
        source: "ai_render",
        asset_url: base ? `${base}/${v.assetPath}` : `/${v.assetPath}`,
        model: v.model,
        active: true,
      }));
    const r = await db.from("hole_views").insert(rows);
    if (r.error) throw new Error(`hole_views: ${r.error.message}`);
    console.log(`load-v2 ${slug}: ${rows.length} hole_views rows`);
  }
}

export async function loadV2(args: V2Args): Promise<void> {
  const rows = await selectCourses(args);
  const plans: Plan[] = [];
  for (const row of rows) {
    const p = await plan(row);
    if (args.all && !p.holes && !p.r2.length) continue;
    plans.push(p);
  }
  if (args.dryRun) {
    for (const p of plans) printPlan(p);
    console.log(`\nload-v2 --dry-run: ${plans.length} course(s); nothing written`);
    return;
  }
  const db = await requireServiceClient();
  const ids = await placeIds(db, plans.map((p) => p.row.slug));
  const s3 = plans.some((p) => p.r2.length) ? await r2Client() : null;
  for (const p of plans) {
    const placeId = ids.get(p.row.slug);
    if (!placeId) {
      console.error(`load-v2 ${p.row.slug}: not in public.places — run \`etl load\` first`);
      process.exitCode = 1;
      continue;
    }
    await loadDb(db, placeId, p);
    for (const o of p.r2) {
      await s3!.send(
        new PutObjectCommand({ Bucket: BUCKET, Key: o.key, Body: await readFile(o.file), ContentType: o.contentType, CacheControl: o.cacheControl }),
      );
    }
    if (p.r2.length) console.log(`load-v2 ${p.row.slug}: ${p.r2.length} objects pushed to R2`);
  }
}
