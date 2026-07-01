"""
FastAPI backend for TorchXRayVision: upload a chest X-ray, pick a model and
device (CPU/GPU/auto), get pathology predictions back.

The frontend is a separate Next.js app (see ../../frontend) that talks to
this API over HTTP, so CORS is left open by default.
"""
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .model_manager import AVAILABLE_MODELS, manager
from .schemas import DeviceConfigRequest, DeviceStatus, LocalizeResponse, PredictionResponse

app = FastAPI(title="TorchXRayVision API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

API_PREFIX = "/api"


@app.get(f"{API_PREFIX}/health")
def health():
    return {"status": "ok"}


@app.get(f"{API_PREFIX}/device", response_model=DeviceStatus)
def get_device():
    return manager.status()


@app.post(f"{API_PREFIX}/device", response_model=DeviceStatus)
def set_device(config: DeviceConfigRequest):
    try:
        manager.set_device_preference(config.device)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return manager.status()


@app.get(f"{API_PREFIX}/models")
def list_models():
    return {"models": AVAILABLE_MODELS, "current": manager.current_model_name}


@app.post(f"{API_PREFIX}/predict", response_model=PredictionResponse)
async def predict(file: UploadFile = File(...), model: str = None):
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Please upload an image file (png/jpg).")

    image_bytes = await file.read()
    try:
        result = manager.predict(image_bytes, model_name=model)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    return result


@app.post(f"{API_PREFIX}/localize", response_model=LocalizeResponse)
async def localize(file: UploadFile = File(...), pathology: str = None, model: str = None):
    """Grad-CAM based bounding box for a single pathology (weakly-supervised
    localization -- torchxrayvision has no dedicated object detector)."""
    if not pathology:
        raise HTTPException(status_code=400, detail="Query parameter 'pathology' is required.")
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Please upload an image file (png/jpg).")

    image_bytes = await file.read()
    try:
        result = manager.localize(image_bytes, pathology=pathology, model_name=model)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    return result
