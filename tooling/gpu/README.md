# Local GPU jobs

Marker's batch AI runs on a local NVIDIA GPU by default (developed on an RTX 4090, 24 GB),
so it costs nothing per course and nothing per user. Paid providers (Anthropic Batch, Replicate)
remain available as `--provider anthropic|replicate`.

| Job | Server | Port | Used by |
|---|---|---|---|
| Review summaries, descriptions | vLLM, `Qwen/Qwen3-8B` (Apache-2.0) | 8000 | `etl summarize --provider local` |
| Photo-like hole views | SDXL base + ControlNet canny, img2img over our 3D capture (OpenRAIL++) | 7860 | `render --provider local` |

The two don't fit on a 24 GB card together at full precision. Run one, finish the batch, stop
it, then run the other.

## One-time setup

```bash
cd ~/own-model-demo && source demo_env.sh   # shared caches: HF_HOME, UV_CACHE_DIR
cd marker
uv venv tooling/gpu/.venv --python 3.12
uv pip install --python tooling/gpu/.venv/bin/python torch==2.14.0 --index-url https://download.pytorch.org/whl/cu130
uv pip install --python tooling/gpu/.venv/bin/python -r tooling/gpu/requirements.txt
```

vLLM is not installed here: `serve_llm.sh` reuses the vLLM environment at `VLLM_BIN`, which
defaults to the own-model-demo project's.

## Renders

```bash
tooling/gpu/.venv/bin/python tooling/gpu/render_server.py      # waits for "ready on ..."
pnpm --filter @marker/render render --slug <slug> --max-images 80
```

About 6–10 s per 1280×800 view on a 4090 (30 steps). A full 18-hole course is 55 images
(3 tee views × 18 + overview).

## Summaries

```bash
tooling/gpu/serve_llm.sh                                        # waits for "Application startup complete"
pnpm --filter @marker/etl etl summarize --slug <slug>
```

Env overrides: `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL`, `LOCAL_LLM_API_KEY`, `LOCAL_RENDER_URL`,
`RENDER_BASE_MODEL`, `RENDER_CONTROLNET`, `RENDER_VAE`.

Output is always labelled: renders are "AI-rendered" in the app, and summaries are "AI summary of
golfer notes".
