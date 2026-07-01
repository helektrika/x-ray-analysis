# TorchXRayVision App

FastAPI API + Next.js web interface for analyzing chest X-rays with [TorchXRayVision](https://github.com/mlmed/torchxrayvision), with a choice of inference device (CPU / GPU / Auto). Backend managed with [uv](https://docs.astral.sh/uv/), Docker images provided for both services.

## Structure

```
backend/
  pyproject.toml       # Python dependencies (uv)
  Dockerfile
  app/
    main.py             # FastAPI routes
    model_manager.py     # model loading, device management, inference
    schemas.py           # Pydantic models
frontend/
  package.json
  Dockerfile            # stages: dev (hot-reload) / builder / runner (prod)
  app/                  # Next.js App Router (page.tsx, layout.tsx, globals.css)
  components/XRayAnalyzer.tsx
  lib/api.ts             # HTTP client for the backend
docker-compose.yml      # dev mode: hot-reload, code bind-mounted
docker-compose.gpu.yml  # GPU overlay (NVIDIA Container Toolkit)
docker-compose.prod.yml # production: optimized builds, Traefik labels
start.sh / start.bat     # backend locally without Docker (uv)
frontend/start.sh        # frontend locally without Docker (npm)
```

## Option A — Docker (dev mode, hot-reload)

`docker-compose.yml` is set up for development: source code is bind-mounted into both containers, so any change is picked up immediately, no rebuild required.

```bash
docker compose up --build
```

- Frontend (`next dev`, Fast Refresh): http://localhost:3000
- API (`uvicorn --reload`): http://localhost:8000

- Backend: only `backend/app/` is mounted; if you change `pyproject.toml` (new dependency), you need to rebuild (`docker compose up --build backend`).
- Frontend: all of `frontend/` is mounted (except `node_modules` and `.next`, kept inside the container); a change in `package.json` also requires a rebuild.

To enable GPU (requires the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) on the host):

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up --build
```

The standard PyTorch wheel bundles its own CUDA runtime: the same image works on a CPU-only machine or with `--gpus all` / the GPU overlay. The actual device choice stays configurable at runtime via `POST /api/device`.

### Production build

`docker-compose.prod.yml` builds the optimized frontend (`runner` stage, no hot-reload) and runs the backend without `--reload`, with no source bind-mounts — code is baked into the images. It's set up to sit behind an existing [Traefik](https://doc.traefik.io/traefik/) reverse proxy on an external Docker network:

```bash
docker network create web   # skip if it already exists / Traefik already created it
docker compose -f docker-compose.prod.yml up -d --build
```

This assumes:
- Traefik is already running, attached to the `web` network, with a `cloudflare` certresolver configured for TLS.
- DNS for the configured host (`x-ray-analysis.helektrika.com` by default — edit the `Host(...)` rules in `docker-compose.prod.yml` for your own domain) points at this machine.
- No ports are published to the host directly; Traefik reaches both containers over the `web` network using the `traefik.http.services.*.loadbalancer.server.port` labels.

Frontend and API are served from the same host, with Traefik path-routing `/api` to the backend (see the `PathPrefix` + `priority` labels) and everything else to the frontend. Because `NEXT_PUBLIC_API_URL` is inlined into the client bundle at **build** time (not read at container start), it's passed as a Docker build `arg` — defaulting to the site's own origin — rather than a runtime `environment:` entry; override it with `NEXT_PUBLIC_API_URL=https://your-domain docker compose -f docker-compose.prod.yml up -d --build` if you change the domain.

The backend intentionally runs a single uvicorn worker: device preference and the loaded-model cache live in an in-process singleton with no cross-process shared state, so multiple workers would make `POST /api/device` inconsistent and reload models redundantly in memory.

## Option B — Without Docker

### Backend (uv)

```bash
cd backend
uv sync
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
# or simply: ./start.sh (../start.bat on Windows)
```

Install uv if needed: https://docs.astral.sh/uv/getting-started/installation/

GPU: the default `torch` wheel (from PyPI) already supports CUDA if NVIDIA drivers are present on the machine — no extra install needed.

### Frontend (Next.js)

```bash
cd frontend
cp .env.example .env.local   # adjust NEXT_PUBLIC_API_URL if needed
npm install
npm run dev
# or simply: ./start.sh
```

Interface available at http://localhost:3000.

First analysis call: torchxrayvision downloads the chosen model's weights from GitHub (internet connection required the first time, then cached locally — persisted in Docker via the `torchxrayvision-cache` volume).

### Clickable examples (no upload needed)

Drop images (`.png`, `.jpg`, `.jpeg`, `.webp`) into `frontend/public/examples/`: they automatically appear as clickable thumbnails in the "Examples" section of the UI (route `/examples-list`, generated dynamically — no rebuild needed, including inside the dev container which bind-mounts this folder). The filename becomes the label (`cardiomegaly-01.png` → "Cardiomegaly 01"). No images are included by default: see `frontend/public/examples/README.md`.

Note: this route deliberately lives outside `/api/*`. In production, Traefik routes `Host(...) && PathPrefix(/api)` straight to the FastAPI backend (see `docker-compose.prod.yml`), which has no such route of its own — anything placed under `/api` on the frontend would 404 before ever reaching Next.js.

## API

| Method | Route | Description |
|---|---|---|
| GET | `/api/health` | Ping |
| GET | `/api/device` | Device status (preference, resolved, GPU available) |
| POST | `/api/device` | `{"device": "cpu"\|"gpu"\|"auto"}` — changes the preference |
| GET | `/api/models` | List of available pretrained models |
| POST | `/api/predict?model=<name>` | Upload `file` (image), returns per-pathology probabilities |
| POST | `/api/localize?model=<name>&pathology=<name>` | Upload `file` (image), returns a bounding box + a heatmap for the given pathology |

`"gpu"` fails explicitly if no CUDA GPU is available. `"auto"` uses the GPU if present, otherwise the CPU.

### Bounding box + heatmap detection

torchxrayvision only provides classifiers (no trained object detector). The bounding box and heatmap are therefore obtained via **Grad-CAM**: the activation map of the last convolutional layer is computed for the chosen pathology, encoded as a PNG (data URI, black→red→yellow→white gradient, alpha proportional to activation) and reprojected into the original image's coordinates; the box is the bounding rectangle of the region exceeding 50% of the peak activation. This is a standard weakly-supervised localization technique, but an approximation — not a clinically validated detection. `box`/`heatmap` are `null` if no region stands out clearly.

## Frontend features

- **Radar chart** of the 8 most likely pathologies (Chart.js), in addition to the detailed bar list.
- **Grad-CAM heatmap** overlaid on the image, with a checkbox and an opacity slider; toggle per pathology via "View heatmap" on each row.
- **Automatic localization**: after analysis, the 3 most likely pathologies (score ≥ 15%) are automatically localized (box + heatmap), no extra click needed.
- **Zoom / pan / brightness / contrast** on the image: scroll wheel to zoom (centered), drag to pan once zoomed, sliders for brightness and contrast, reset button.
- **Drag & drop** an image anywhere in the settings panel, or **paste** (Ctrl+V) an image from the clipboard — in addition to the upload button and clickable examples.

## Available models

`densenet121-res224-all`, `densenet121-res224-nih`, `densenet121-res224-pc`, `densenet121-res224-chex`, `densenet121-res224-rsna`, `densenet121-res224-mimic_nb`, `densenet121-res224-mimic_ch`, `resnet50-res512-all`.

## Disclaimer

Technical demonstration tool — do not use for actual medical diagnosis.
