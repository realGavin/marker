#!/usr/bin/env bash
# Local OpenAI-compatible LLM for Marker's batch text jobs (review summaries, descriptions),
# served by vLLM on the local GPU. Consumed by `etl summarize --provider local`.
#
#   tooling/gpu/serve_llm.sh                 # Qwen/Qwen3-8B on http://localhost:8000/v1
#   LOCAL_LLM_MODEL=Qwen/Qwen3-14B-AWQ tooling/gpu/serve_llm.sh
#
# vLLM lives in its own environment (it pins its own torch). Point VLLM_BIN at it; the default
# reuses the one already installed for the own-model-demo project on this machine.
set -euo pipefail
MODEL=${LOCAL_LLM_MODEL:-Qwen/Qwen3-8B}
PORT=${LOCAL_LLM_PORT:-8000}
VLLM_BIN=${VLLM_BIN:-$HOME/own-model-demo/own-model-demo/.venv/bin/vllm}
# 0.85 when running alone. Drop to ~0.45 with --quantization fp8 to share the GPU with the
# render server, but the default workflow runs the two jobs one after the other.
GPU_UTIL=${LOCAL_LLM_GPU_UTIL:-0.85}
EXTRA=()
if [ -n "${LOCAL_LLM_QUANT:-}" ]; then EXTRA+=(--quantization "$LOCAL_LLM_QUANT"); fi
# Triton compiles small C launchers at startup and needs a C compiler. Without gcc (and no
# sudo), use Zig's bundled clang: `uv pip install ziglang` into tooling/gpu/.venv and the
# ~/.local/bin/zigcc wrapper (see README). LOCAL_LLM_EAGER=1 also skips torch.compile.
if [ -z "${CC:-}" ] && ! command -v cc >/dev/null 2>&1 && [ -x "$HOME/.local/bin/zigcc" ]; then
  export CC="$HOME/.local/bin/zigcc"
fi
if [ "${LOCAL_LLM_EAGER:-0}" = "1" ]; then EXTRA+=(--enforce-eager); fi
exec "$VLLM_BIN" serve "$MODEL" \
  --host 127.0.0.1 --port "$PORT" --api-key "${LOCAL_LLM_API_KEY:-local}" \
  --max-model-len "${LOCAL_LLM_MAX_LEN:-8192}" --gpu-memory-utilization "$GPU_UTIL" \
  "${EXTRA[@]}"
