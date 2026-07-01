export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export type DevicePreference = "cpu" | "gpu" | "auto";

export interface DeviceStatus {
  device_preference: DevicePreference;
  resolved_device: "cpu" | "cuda";
  cuda_available: boolean;
  cuda_device_name: string | null;
  current_model: string;
}

export interface ModelsResponse {
  models: string[];
  current: string;
}

export interface PredictionResponse {
  model: string;
  device: string;
  predictions: Record<string, number>;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LocalizeResponse {
  pathology: string;
  model: string;
  device: string;
  box: BoundingBox | null;
  heatmap: string | null;
}

export interface ExampleImage {
  name: string;
  url: string;
}

interface ApiErrorBody {
  detail?: string;
}

async function parseErrorDetail(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as ApiErrorBody;
    return body.detail ?? fallback;
  } catch {
    return fallback;
  }
}

export async function fetchModels(): Promise<ModelsResponse> {
  const res = await fetch(`${API_BASE}/api/models`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseErrorDetail(res, "Could not fetch the list of models."));
  }
  return res.json();
}

export async function fetchDeviceStatus(): Promise<DeviceStatus> {
  const res = await fetch(`${API_BASE}/api/device`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseErrorDetail(res, "Could not fetch device status."));
  }
  return res.json();
}

export async function setDevicePreference(device: DevicePreference): Promise<DeviceStatus> {
  const res = await fetch(`${API_BASE}/api/device`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ device }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorDetail(res, "Device configuration error."));
  }
  return res.json();
}

export async function predictImage(file: File, model: string): Promise<PredictionResponse> {
  const form = new FormData();
  form.append("file", file);

  const res = await fetch(`${API_BASE}/api/predict?model=${encodeURIComponent(model)}`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    throw new Error(await parseErrorDetail(res, "Error analyzing the image."));
  }
  return res.json();
}

export async function fetchExamples(): Promise<ExampleImage[]> {
  // Served by this Next.js app itself (app/examples-list/route.ts), not the
  // FastAPI backend -- deliberately a relative URL, no API_BASE prefix, and
  // deliberately NOT under /api/* (in production, Traefik routes /api/*
  // straight to the backend, which would 404 this).
  try {
    const res = await fetch("/examples-list", { cache: "no-store" });
    if (!res.ok) return [];
    const data = (await res.json()) as { examples?: ExampleImage[] };
    return data.examples ?? [];
  } catch {
    return [];
  }
}

export async function localizePathology(
  file: File,
  model: string,
  pathology: string
): Promise<LocalizeResponse> {
  const form = new FormData();
  form.append("file", file);

  const params = new URLSearchParams({ model, pathology });
  const res = await fetch(`${API_BASE}/api/localize?${params.toString()}`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    throw new Error(await parseErrorDetail(res, "Error while localizing."));
  }
  return res.json();
}
