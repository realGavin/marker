import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadDotEnv } from "../env.js";

/**
 * Service-role Supabase client for V2 ETL jobs (bypasses RLS — never ships in
 * the app). Reads SUPABASE_URL plus SUPABASE_SERVICE_ROLE_KEY (contract §7
 * name) or the legacy SUPABASE_SECRET_KEY from the environment / tooling/etl/.env.
 * Returns null when not configured so --dry-run paths can work without env.
 */
export async function serviceClient(): Promise<SupabaseClient | null> {
  await loadDotEnv();
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function requireServiceClient(): Promise<SupabaseClient> {
  const c = await serviceClient();
  if (!c) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) must be set in tooling/etl/.env");
  return c;
}

/** slug → places.id for golf courses. */
export async function placeIds(db: SupabaseClient, slugs: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < slugs.length; i += 200) {
    const { data, error } = await db.from("places").select("id, slug").eq("niche_id", "golf").in("slug", slugs.slice(i, i + 200));
    if (error) throw new Error(`places lookup: ${error.message}`);
    for (const r of data ?? []) out.set(r.slug as string, r.id as string);
  }
  return out;
}
