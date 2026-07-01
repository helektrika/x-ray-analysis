"""
Model loading, device management, and inference logic for TorchXRayVision.

Bounding-box "detection" is implemented as Grad-CAM weakly-supervised
localization on top of the pretrained classifiers: torchxrayvision only
ships multi-label classification models (no trained object detector), so
boxes are derived from the class activation map of the requested pathology
rather than from a dedicated detection head. This is the standard technique
used in the chest X-ray literature (e.g. CAM localization on NIH ChestX-ray14)
and requires no extra training data, but it is an approximation, not a
clinically validated detector.
"""
import base64
import io
import threading

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

import torchxrayvision as xrv

# Available pretrained weight sets bundled with torchxrayvision.
AVAILABLE_MODELS = [
    "densenet121-res224-all",
    "densenet121-res224-nih",
    "densenet121-res224-pc",
    "densenet121-res224-chex",
    "densenet121-res224-rsna",
    "densenet121-res224-mimic_nb",
    "densenet121-res224-mimic_ch",
    "resnet50-res512-all",
]

DEFAULT_MODEL = "densenet121-res224-all"

CAM_THRESHOLD = 0.5  # fraction of the CAM's peak activation used to carve out the box
HEATMAP_MAX_SIDE = 768  # cap the exported heatmap PNG's largest dimension


def cuda_available() -> bool:
    try:
        return torch.cuda.is_available()
    except Exception:
        return False


def resolve_device(preference: str) -> str:
    """Turn a user preference ("cpu" | "gpu" | "auto") into a real torch device string."""
    preference = (preference or "auto").lower()
    if preference == "cpu":
        return "cpu"
    if preference == "gpu":
        if not cuda_available():
            raise RuntimeError("GPU requested but no CUDA device is available on this machine.")
        return "cuda"
    # auto
    return "cuda" if cuda_available() else "cpu"


class ModelManager:
    """Caches loaded models per (weights, device) pair and runs inference."""

    def __init__(self):
        self._lock = threading.Lock()
        # Forward/backward passes mutate shared state on the cached model
        # (autograd .grad buffers), so only one inference runs at a time.
        self._infer_lock = threading.Lock()
        self._cache = {}
        self.device_preference = "auto"  # cpu | gpu | auto
        self.current_model_name = DEFAULT_MODEL

    # -- device / config -------------------------------------------------
    def set_device_preference(self, preference: str) -> str:
        # validate early (raises if gpu requested but unavailable)
        resolved = resolve_device(preference)
        self.device_preference = preference.lower()
        return resolved

    def status(self) -> dict:
        resolved = resolve_device(self.device_preference)
        return {
            "device_preference": self.device_preference,
            "resolved_device": resolved,
            "cuda_available": cuda_available(),
            "cuda_device_name": torch.cuda.get_device_name(0) if cuda_available() else None,
            "current_model": self.current_model_name,
        }

    # -- model loading -----------------------------------------------------
    def get_model(self, model_name: str):
        model_name = model_name or self.current_model_name
        if model_name not in AVAILABLE_MODELS:
            raise ValueError(f"Unknown model '{model_name}'. Available: {AVAILABLE_MODELS}")

        device = resolve_device(self.device_preference)
        key = (model_name, device)

        with self._lock:
            if key in self._cache:
                self.current_model_name = model_name
                return self._cache[key], device

            if model_name.startswith("resnet50"):
                model = xrv.models.ResNet(weights=model_name)
            else:
                model = xrv.models.DenseNet(weights=model_name)

            model.eval()
            model.to(device)
            self._cache[key] = model
            self.current_model_name = model_name
            return model, device

    # -- shared preprocessing ------------------------------------------------
    def _preprocess(self, image_bytes: bytes, device: str):
        """Returns (tensor, meta) where meta carries what's needed to map
        model-space (resolution x resolution) coordinates back to pixel
        coordinates in the original uploaded image."""
        img = Image.open(io.BytesIO(image_bytes)).convert("L")
        orig_w, orig_h = img.size

        img_arr = np.array(img).astype(np.float32)
        img_arr = xrv.datasets.normalize(img_arr, 255)
        img_arr = img_arr[None, ...]  # (1, H, W)

        cropped = xrv.datasets.XRayCenterCrop()(img_arr)
        crop_size = cropped.shape[-1]
        starty = orig_h // 2 - crop_size // 2
        startx = orig_w // 2 - crop_size // 2

        resolution = 224 if "res224" in self.current_model_name else 512
        resized = xrv.datasets.XRayResizer(resolution)(cropped)

        tensor = torch.from_numpy(resized).unsqueeze(0).float().to(device)

        meta = {
            "orig_w": orig_w,
            "orig_h": orig_h,
            "crop_size": crop_size,
            "startx": startx,
            "starty": starty,
            "resolution": resolution,
        }
        return tensor, meta

    # -- inference ----------------------------------------------------------
    def predict(self, image_bytes: bytes, model_name: str = None) -> dict:
        model, device = self.get_model(model_name)

        with self._infer_lock:
            tensor, _meta = self._preprocess(image_bytes, device)
            with torch.no_grad():
                outputs = model(tensor)
            probs = outputs[0].detach().cpu().numpy()

        pathologies = model.pathologies
        results = {
            path: float(prob)
            for path, prob in zip(pathologies, probs)
            if path  # torchxrayvision pads with empty strings for unused outputs
        }
        # sort descending by probability
        results = dict(sorted(results.items(), key=lambda kv: kv[1], reverse=True))

        return {
            "model": self.current_model_name,
            "device": device,
            "predictions": results,
        }

    # -- Grad-CAM bounding box localization ----------------------------------
    @staticmethod
    def _forward_features_logits(model, tensor: torch.Tensor):
        """Replicates the model's forward pass up to the raw (pre-sigmoid)
        classifier logits, but keeps a handle on the last conv feature map
        with its gradient retained, for Grad-CAM."""
        if isinstance(model, xrv.models.DenseNet):
            feat = model.features(tensor)
            feat = F.relu(feat)
            feat.retain_grad()
            pooled = F.adaptive_avg_pool2d(feat, (1, 1)).flatten(1)
            logits = model.classifier(pooled)
        elif isinstance(model, xrv.models.ResNet):
            m = model.model
            x = m.conv1(tensor)
            x = m.bn1(x)
            x = m.relu(x)
            x = m.maxpool(x)
            x = m.layer1(x)
            x = m.layer2(x)
            x = m.layer3(x)
            feat = m.layer4(x)
            feat.retain_grad()
            pooled = m.avgpool(feat).flatten(1)
            logits = m.fc(pooled)
        else:
            raise TypeError(f"Unsupported model architecture for Grad-CAM: {type(model)}")

        return logits, feat

    @staticmethod
    def _colorize(cam: np.ndarray) -> np.ndarray:
        """Maps a normalized (0..1) activation map to an RGB "hot" colormap
        (black -> red -> yellow -> white) without pulling in matplotlib."""
        t = np.clip(cam, 0.0, 1.0)
        r = np.clip(3 * t, 0.0, 1.0)
        g = np.clip(3 * t - 1.0, 0.0, 1.0)
        b = np.clip(3 * t - 2.0, 0.0, 1.0)
        rgb = np.stack([r, g, b], axis=-1)
        return (rgb * 255).astype(np.uint8)

    def _render_heatmap(self, full_cam: np.ndarray) -> str:
        """Renders a normalized (0..1) activation map, already sized to the
        original image, as a transparent-where-cold RGBA PNG data URI. Alpha
        is proportional to activation, so the heatmap fades out on its own
        outside the region the model attended to."""
        h, w = full_cam.shape
        if max(h, w) > HEATMAP_MAX_SIDE:
            scale = HEATMAP_MAX_SIDE / max(h, w)
            cam_t = torch.from_numpy(full_cam)[None, None]
            cam_t = F.interpolate(cam_t, size=(max(1, int(h * scale)), max(1, int(w * scale))), mode="bilinear", align_corners=False)
            full_cam = cam_t[0, 0].numpy()

        rgb = self._colorize(full_cam)
        alpha = (np.clip(full_cam, 0.0, 1.0) * 255).astype(np.uint8)
        rgba = np.dstack([rgb, alpha])

        buf = io.BytesIO()
        Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/png;base64,{encoded}"

    @staticmethod
    def _cam_to_bbox(cam: np.ndarray, threshold: float = CAM_THRESHOLD):
        """cam is a normalized (0..1) 2D activation map. Returns the
        (row_min, col_min, row_max, col_max) bounding box of the region above
        `threshold`, or None if nothing clears the bar."""
        mask = cam >= threshold
        if not mask.any():
            return None
        rows = np.any(mask, axis=1)
        cols = np.any(mask, axis=0)
        row_min, row_max = np.where(rows)[0][[0, -1]]
        col_min, col_max = np.where(cols)[0][[0, -1]]
        return int(row_min), int(col_min), int(row_max), int(col_max)

    def localize(self, image_bytes: bytes, pathology: str, model_name: str = None) -> dict:
        """Grad-CAM based bounding box for a single pathology. Returns box
        coordinates normalized to [0, 1] relative to the *original* uploaded
        image, so the frontend can overlay it regardless of display size."""
        model, device = self.get_model(model_name)
        pathologies = model.pathologies

        if pathology not in pathologies or pathology == "":
            raise ValueError(f"Unknown pathology '{pathology}' for model '{self.current_model_name}'.")
        class_idx = pathologies.index(pathology)

        with self._infer_lock:
            tensor, meta = self._preprocess(image_bytes, device)
            tensor.requires_grad_(True)

            model.zero_grad(set_to_none=True)
            logits, feat = self._forward_features_logits(model, tensor)
            logits[0, class_idx].backward()

            grads = feat.grad
            if grads is None:
                raise RuntimeError("Could not compute the activation map for this pathology.")

            weights = grads.mean(dim=(2, 3), keepdim=True)
            cam = F.relu((weights * feat).sum(dim=1, keepdim=True))
            cam = F.interpolate(cam, size=(meta["resolution"], meta["resolution"]), mode="bilinear", align_corners=False)
            cam = cam[0, 0].detach().cpu().numpy()

            model.zero_grad(set_to_none=True)

        base_response = {"pathology": pathology, "model": self.current_model_name, "device": device}

        cam_max = float(cam.max())
        if cam_max <= 0:
            return {**base_response, "box": None, "heatmap": None}
        cam = cam / cam_max

        # Reproject the (resolution x resolution) CAM into the full original
        # image: it only ever "saw" the center-cropped square, so everywhere
        # else stays at zero activation (fully transparent in the heatmap).
        scale = meta["crop_size"] / meta["resolution"]
        cam_t = torch.from_numpy(cam)[None, None]
        cam_crop = F.interpolate(cam_t, size=(meta["crop_size"], meta["crop_size"]), mode="bilinear", align_corners=False)
        cam_crop = cam_crop[0, 0].numpy()

        full_cam = np.zeros((meta["orig_h"], meta["orig_w"]), dtype=np.float32)
        full_cam[meta["starty"]:meta["starty"] + meta["crop_size"], meta["startx"]:meta["startx"] + meta["crop_size"]] = cam_crop
        heatmap = self._render_heatmap(full_cam)

        box = self._cam_to_bbox(cam)
        if box is None:
            return {**base_response, "box": None, "heatmap": heatmap}

        row_min, col_min, row_max, col_max = box
        x0 = meta["startx"] + col_min * scale
        y0 = meta["starty"] + row_min * scale
        x1 = meta["startx"] + (col_max + 1) * scale
        y1 = meta["starty"] + (row_max + 1) * scale

        box_norm = {
            "x": max(0.0, min(1.0, x0 / meta["orig_w"])),
            "y": max(0.0, min(1.0, y0 / meta["orig_h"])),
            "width": max(0.0, min(1.0, (x1 - x0) / meta["orig_w"])),
            "height": max(0.0, min(1.0, (y1 - y0) / meta["orig_h"])),
        }

        return {**base_response, "box": box_norm, "heatmap": heatmap}


manager = ModelManager()
