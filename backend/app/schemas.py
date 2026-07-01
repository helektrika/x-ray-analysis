from typing import Dict, Optional

from pydantic import BaseModel


class DeviceConfigRequest(BaseModel):
    device: str  # "cpu" | "gpu" | "auto"


class DeviceStatus(BaseModel):
    device_preference: str
    resolved_device: str
    cuda_available: bool
    cuda_device_name: Optional[str] = None
    current_model: str


class PredictionResponse(BaseModel):
    model: str
    device: str
    predictions: Dict[str, float]


class BoundingBox(BaseModel):
    """Coordinates normalized to [0, 1] relative to the original uploaded
    image (x/y = top-left corner), so the frontend can overlay the box on
    the image regardless of its displayed size."""

    x: float
    y: float
    width: float
    height: float


class LocalizeResponse(BaseModel):
    pathology: str
    model: str
    device: str
    box: Optional[BoundingBox] = None
    heatmap: Optional[str] = None  # data:image/png;base64,... sized to the original image
