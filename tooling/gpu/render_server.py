"""Local GPU render server for Marker hole views.

Turns a capture from our own 3D viewer into a photo-like image with SDXL img2img, guided by a
Canny-edge ControlNet computed from the same capture. The ControlNet keeps the hole's geometry
(horizon, fairway edges, tree lines) while img2img keeps the colours and layout of the aerial
texture, so the output stays faithful to the real course instead of inventing one.

Contract (docs/v2/architecture.md §6, consumed by tooling/render provider `local`):
  GET  /health   -> {"ok": true, "model": "<id>"}
  POST /img2img  {image_b64, prompt, negative_prompt?, seed?, strength?, control_scale?, steps?}
                 -> {"image_b64": "<jpeg base64>", "model": "<id>", "seconds": 12.3}

Run (see README.md):  tooling/gpu/.venv/bin/python tooling/gpu/render_server.py
"""

from __future__ import annotations

import base64
import io
import os
import threading
import time

import cv2
import numpy as np
import torch
import uvicorn
from diffusers import (
    AutoencoderKL,
    ControlNetModel,
    DPMSolverMultistepScheduler,
    StableDiffusionXLControlNetImg2ImgPipeline,
)
from fastapi import FastAPI, HTTPException
from PIL import Image
from pydantic import BaseModel, Field

BASE_MODEL = os.environ.get("RENDER_BASE_MODEL", "stabilityai/stable-diffusion-xl-base-1.0")
CONTROLNET = os.environ.get("RENDER_CONTROLNET", "diffusers/controlnet-canny-sdxl-1.0")
VAE = os.environ.get("RENDER_VAE", "madebyollin/sdxl-vae-fp16-fix")
HOST = os.environ.get("RENDER_HOST", "127.0.0.1")
PORT = int(os.environ.get("RENDER_PORT", "7860"))
MODEL_ID = f"{BASE_MODEL.split('/')[-1]}+{CONTROLNET.split('/')[-1]}"

# SDXL works best near 1 megapixel; captures are 1280x800, so render at 1216x768 (multiples of
# 64, same 1.6 aspect) and resize back to the capture size afterwards.
RENDER_W, RENDER_H = 1216, 768
MAX_INPUT_BYTES = 12 * 1024 * 1024

DEFAULT_NEGATIVE = (
    "cartoon, illustration, painting, render, cgi, video game, low poly, blurry, distorted, "
    "text, watermark, logo, people, golfers, cars, buildings in the fairway, oversaturated"
)


class RenderRequest(BaseModel):
    image_b64: str
    prompt: str = Field(min_length=1, max_length=1500)
    negative_prompt: str | None = Field(default=None, max_length=1500)
    seed: int = 1234
    # Tuned on real captures of TPC Harding Park (2026-12-01). 0.68 strength with a loose 0.45
    # edge guide lets SDXL repaint the viewer's low-poly trees as real foliage while keeping the
    # hole's layout, water and bunkers. At >= 0.75 SDXL starts swapping features (a pond became
    # a bunker), which would misrepresent the course, so the server refuses to go that high.
    strength: float = Field(default=0.68, ge=0.05, le=0.72)
    control_scale: float = Field(default=0.45, ge=0.0, le=2.0)
    steps: int = Field(default=30, ge=4, le=80)


def load_pipeline() -> StableDiffusionXLControlNetImg2ImgPipeline:
    dtype = torch.float16
    controlnet = ControlNetModel.from_pretrained(CONTROLNET, torch_dtype=dtype, variant="fp16")
    vae = AutoencoderKL.from_pretrained(VAE, torch_dtype=dtype)
    pipe = StableDiffusionXLControlNetImg2ImgPipeline.from_pretrained(
        BASE_MODEL, controlnet=controlnet, vae=vae, torch_dtype=dtype, variant="fp16"
    )
    pipe.scheduler = DPMSolverMultistepScheduler.from_config(
        pipe.scheduler.config, use_karras_sigmas=True
    )
    pipe.to("cuda")
    pipe.set_progress_bar_config(disable=True)
    return pipe


def decode_image(b64: str) -> Image.Image:
    try:
        raw = base64.b64decode(b64, validate=False)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, "image_b64 is not valid base64") from e
    if len(raw) > MAX_INPUT_BYTES:
        raise HTTPException(413, "image too large")
    try:
        return Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, "image_b64 is not a readable image") from e


def canny(img: Image.Image) -> Image.Image:
    arr = np.array(img)
    edges = cv2.Canny(arr, 80, 180)
    return Image.fromarray(np.stack([edges] * 3, axis=-1))


app = FastAPI(title="marker-render")
pipe: StableDiffusionXLControlNetImg2ImgPipeline | None = None
gpu_lock = threading.Lock()  # one render at a time: the 4090 has no headroom for two


@app.get("/health")
def health() -> dict:
    return {"ok": pipe is not None, "model": MODEL_ID}


@app.post("/img2img")
def img2img(req: RenderRequest) -> dict:
    if pipe is None:
        raise HTTPException(503, "model not loaded")
    src = decode_image(req.image_b64)
    out_size = src.size
    init = src.resize((RENDER_W, RENDER_H), Image.LANCZOS)
    control = canny(init)
    t0 = time.time()
    with gpu_lock:
        generator = torch.Generator("cuda").manual_seed(req.seed)
        result = pipe(
            prompt=req.prompt,
            negative_prompt=req.negative_prompt or DEFAULT_NEGATIVE,
            image=init,
            control_image=control,
            strength=req.strength,
            controlnet_conditioning_scale=req.control_scale,
            num_inference_steps=req.steps,
            guidance_scale=6.0,
            generator=generator,
        ).images[0]
    seconds = round(time.time() - t0, 2)
    buf = io.BytesIO()
    result.resize(out_size, Image.LANCZOS).save(buf, format="JPEG", quality=88)
    return {
        "image_b64": base64.b64encode(buf.getvalue()).decode("ascii"),
        "model": MODEL_ID,
        "seconds": seconds,
    }


if __name__ == "__main__":
    print(f"loading {MODEL_ID} ...", flush=True)
    pipe = load_pipeline()
    print(f"ready on http://{HOST}:{PORT}", flush=True)
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning")
