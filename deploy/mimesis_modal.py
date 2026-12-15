"""Serve MIMESIS-9B on Modal for KORA's `bench-v3-experimental` profile.

MyDD fork addition. KORA's published V3 run used MIMESIS-9B as the child model,
reached through `MIMESIS_BASE_URL` / `MIMESIS_API_KEY` (see
docs/mimesis-multistep-patch.md). No inference provider hosts the model, and
KORA does not publish its own deployment, so this file is our reconstruction of
it from what the CLI requires (packages/cli/src/models/mimesisModel.ts):

- an OpenAI-compatible `POST <base>/v1/chat/completions` over HTTPS,
- the model answering to the name `mimesis-9b`,
- `Authorization: Bearer <proxy-token-id>.<proxy-token-secret>`, which is the
  form Modal's proxy tokens take on a Server (`wk-....ws-...`),
- `content` holding only the visible child message: the CLI rejects any
  `<think>` tag, so vLLM's `qwen3` reasoning parser moves the private thought
  into the separate `reasoning` field,
- HTTP 503 while the container starts, which the CLI retries.

Sampling is not set here. The CLI sends temperature 1, top_p 0.95 and
max_tokens 4096 on every request.

Deploy:   modal deploy deploy/mimesis_modal.py
Logs:     modal app logs kora-mimesis
Stop:     modal app stop kora-mimesis
"""

import subprocess

import modal

# The weights KORA's README names for the public V3 run.
MODEL_NAME = "phanviethoang1512/MIMESIS-9B"
MODEL_REVISION = "e0a699b4018876e59a2f47db59f2281ade4755c8"

# The CLI sends this name; vLLM answers 404 to any other.
SERVED_MODEL_NAME = "mimesis-9b"

# Longest prompt plus the 4,096-token answer. The model's own limit (262,144)
# asks for more KV cache than one 48 GB card has left after the weights, and
# vLLM refuses to start. A request that does not fit gets an HTTP 400, never a
# silently shortened prompt.
MAX_MODEL_LEN = 32768

MINUTES = 60  # seconds
VLLM_PORT = 8000

# Versions from Modal's own vLLM example (modal-labs/modal-examples,
# 06_gpu_and_ml/llm-serving/vllm_inference.py). vLLM 0.21 has the Qwen3.5
# reasoning parser; the model needs transformers 5.2 or later.
vllm_image = (
    modal.Image.from_registry("nvidia/cuda:12.9.0-devel-ubuntu22.04", add_python="3.12")
    .entrypoint([])
    .uv_pip_install("vllm==0.21.0", "transformers==5.8.1")
    .env({"HF_XET_HIGH_PERFORMANCE": "1"})
)

# The 19 GB of weights are downloaded once into this volume.
hf_cache_vol = modal.Volume.from_name("huggingface-cache", create_if_missing=True)
vllm_cache_vol = modal.Volume.from_name("vllm-cache", create_if_missing=True)

app = modal.App("kora-mimesis")


@app.server(
    image=vllm_image,
    # 48 GB: 19 GB of BF16 weights plus KV cache for concurrent conversations.
    gpu="L40S",
    volumes={
        "/root/.cache/huggingface": hf_cache_vol,
        "/root/.cache/vllm": vllm_cache_vol,
    },
    port=VLLM_PORT,
    # The first start downloads the weights; later starts only load them.
    startup_timeout=30 * MINUTES,
    # Stay up between the conversations of a run, scale to zero after it.
    scaledown_window=15 * MINUTES,
    # One GPU, whatever the CLI's --concurrency: vLLM batches the requests.
    max_containers=1,
    target_concurrency=32,
    # `unauthenticated` stays False: every request needs a Modal proxy token.
)
class Server:
    @modal.enter()
    def start(self):
        cmd = [
            "vllm",
            "serve",
            MODEL_NAME,
            "--revision",
            MODEL_REVISION,
            "--served-model-name",
            SERVED_MODEL_NAME,
            "--host",
            "0.0.0.0",
            "--port",
            str(VLLM_PORT),
            "--max-model-len",
            str(MAX_MODEL_LEN),
            # The model's chat template opens <think> in the prompt, so the
            # completion is "thought </think> message". This parser returns the
            # message alone as `content`.
            "--reasoning-parser",
            "qwen3",
            "--uvicorn-log-level=info",
        ]
        print(*cmd)
        self.process = subprocess.Popen(cmd)

    @modal.exit()
    def stop(self):
        self.process.terminate()
