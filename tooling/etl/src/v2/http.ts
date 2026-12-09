/**
 * Shared HTTP plumbing for the V2 pipeline. Every outbound request carries the
 * same generic User-Agent (no personal details — see the V2 data contract).
 */

export const USER_AGENT = "marker-etl/2.0 (+https://realgavin.github.io/marker/)";

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** GET with retries/backoff on network errors, 429 and 5xx. Throws on other non-2xx. */
export async function fetchRetry(
  url: string,
  init: RequestInit & { timeoutMs?: number; tries?: number } = {},
): Promise<Response> {
  const tries = init.tries ?? 4;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { "User-Agent": USER_AGENT, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(init.timeoutMs ?? 60_000),
      });
      if (res.ok) return res;
      if (res.status !== 429 && res.status < 500) {
        throw Object.assign(new Error(`HTTP ${res.status} ${url}`), { fatal: true });
      }
      lastErr = new Error(`HTTP ${res.status} ${url}`);
    } catch (e) {
      if ((e as { fatal?: boolean }).fatal) throw e;
      lastErr = e;
    }
    if (attempt < tries) await sleep(1_500 * 2 ** (attempt - 1));
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
