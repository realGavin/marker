/**
 * Local LLM provider (the default for batch text jobs): an OpenAI-compatible
 * chat endpoint served by vLLM on the local GPU box. Plain fetch, no SDK.
 *   LOCAL_LLM_BASE_URL  default http://localhost:8000/v1
 *   LOCAL_LLM_MODEL     default Qwen/Qwen3-8B
 *   LOCAL_LLM_API_KEY   default "local"
 * Requests are deterministic (temperature 0) and Qwen3 "thinking" is turned
 * off via chat_template_kwargs. When a JSON schema is given, vLLM's guided
 * decoding (`response_format: json_schema, strict`) constrains the output;
 * callers still validate with zod.
 */

export interface LocalLlmConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export function localLlmConfig(): LocalLlmConfig {
  return {
    baseUrl: (process.env.LOCAL_LLM_BASE_URL ?? "http://localhost:8000/v1").replace(/\/$/, ""),
    model: process.env.LOCAL_LLM_MODEL ?? "Qwen/Qwen3-8B",
    apiKey: process.env.LOCAL_LLM_API_KEY ?? "local",
  };
}

export interface LocalChatRequest {
  system: string;
  user: string;
  maxTokens: number;
  /** JSON schema for guided decoding; omit for free text. */
  schema?: { name: string; schema: Record<string, unknown> };
}

/** The exact /chat/completions body we send (exported so --dry-run can print it). */
export function localChatBody(cfg: LocalLlmConfig, req: LocalChatRequest): Record<string, unknown> {
  return {
    model: cfg.model,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
    temperature: 0,
    max_tokens: req.maxTokens,
    ...(req.schema
      ? { response_format: { type: "json_schema", json_schema: { name: req.schema.name, schema: req.schema.schema, strict: true } } }
      : {}),
    chat_template_kwargs: { enable_thinking: false },
  };
}

export async function localChat(cfg: LocalLlmConfig, req: LocalChatRequest): Promise<{ text: string; inTok: number; outTok: number }> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify(localChatBody(cfg, req)),
        signal: AbortSignal.timeout(180_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const json = (await res.json()) as {
        choices?: { message?: { content?: string | null } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = json.choices?.[0]?.message?.content ?? "";
      // strip a stray <think>…</think> block in case the template ignored enable_thinking
      return {
        text: text.replace(/<think>[\s\S]*?<\/think>/g, "").trim(),
        inTok: json.usage?.prompt_tokens ?? 0,
        outTok: json.usage?.completion_tokens ?? 0,
      };
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 2_000 * attempt));
    }
  }
  throw new Error(`local LLM at ${cfg.baseUrl}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

/** Fail fast with a clear message when the vLLM server isn't up. */
export async function checkLocalLlm(cfg: LocalLlmConfig): Promise<void> {
  try {
    const res = await fetch(`${cfg.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { data?: { id: string }[] };
    const ids = (json.data ?? []).map((m) => m.id);
    if (ids.length && !ids.includes(cfg.model)) {
      throw new Error(`model ${cfg.model} not served (server has: ${ids.join(", ")}); set LOCAL_LLM_MODEL`);
    }
  } catch (e) {
    throw new Error(
      `local LLM not reachable at ${cfg.baseUrl} (${e instanceof Error ? e.message : e}). ` +
        "Start vLLM (e.g. `vllm serve Qwen/Qwen3-8B`) or pass --provider anthropic.",
    );
  }
}

/** Run `fn` over items with bounded concurrency, preserving order of results. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
