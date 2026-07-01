"use client";

import { ChangeEvent, DragEvent, PointerEvent, useEffect, useRef, useState } from "react";
import {
  BoundingBox,
  DevicePreference,
  DeviceStatus,
  ExampleImage,
  fetchDeviceStatus,
  fetchExamples,
  fetchModels,
  localizePathology,
  predictImage,
  setDevicePreference,
} from "@/lib/api";
import PredictionsRadarChart from "./PredictionsRadarChart";
import {
  BoxIcon,
  CompressIcon,
  CrosshairIcon,
  EyeIcon,
  EyeOffIcon,
  ExpandIcon,
  SpinnerIcon,
  XIcon,
} from "./icons";

const DEVICE_LABELS: { key: DevicePreference; label: string }[] = [
  { key: "auto", label: "Auto" },
  { key: "cpu", label: "CPU" },
  { key: "gpu", label: "GPU" },
];

const BOX_COLORS = ["#4f8cff", "#37c26d", "#e0a530", "#e0455a", "#a06cd5", "#2dd4c4"];
const AUTO_LOCALIZE_TOP_K = 3;
const AUTO_LOCALIZE_THRESHOLD = 0.15;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

interface ActiveBox {
  pathology: string;
  box: BoundingBox;
  heatmap: string | null;
  color: string;
  visible: boolean;
}

function barColor(prob: number): string {
  if (prob > 0.5) return "var(--bad)";
  if (prob > 0.25) return "var(--warn)";
  return "var(--accent)";
}

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

export default function XRayAnalyzer() {
  const [models, setModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [predictions, setPredictions] = useState<Record<string, number> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeBoxes, setActiveBoxes] = useState<ActiveBox[]>([]);
  const [localizing, setLocalizing] = useState<string | null>(null);
  const [localizeErrors, setLocalizeErrors] = useState<Record<string, string>>({});
  const [examples, setExamples] = useState<ExampleImage[]>([]);
  const [selectedExampleUrl, setSelectedExampleUrl] = useState<string | null>(null);
  const [loadingExample, setLoadingExample] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Heatmap / bounding box overlay
  const [focusedPathology, setFocusedPathology] = useState<string | null>(null);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);
  const [heatmapOpacity, setHeatmapOpacity] = useState(0.7);

  // Zoom / pan / brightness / contrast / fullscreen
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const lastPointRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    (async () => {
      try {
        const [modelsRes, deviceRes] = await Promise.all([fetchModels(), fetchDeviceStatus()]);
        setModels(modelsRes.models);
        setSelectedModel(modelsRes.current);
        setDevice(deviceRes);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not connect to the API.");
      }
    })();
    fetchExamples().then(setExamples);
  }, []);

  // Wheel-to-zoom needs a non-passive native listener so preventDefault()
  // actually stops the page from scrolling while zooming the image.
  useEffect(() => {
    const el = previewWrapRef.current;
    if (!el) return;

    function handleWheel(e: WheelEvent) {
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? 0.15 : -0.15);
    }

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, []);

  // Paste an image from the clipboard anywhere on the page.
  useEffect(() => {
    function handlePaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith("image/")) {
          const pasted = item.getAsFile();
          if (pasted) loadFile(pasted);
          break;
        }
      }
    }
    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (zoom === 1) setPan({ x: 0, y: 0 });
  }, [zoom]);

  // Escape closes fullscreen, and the page stops scrolling behind it.
  useEffect(() => {
    if (!isFullscreen) return;

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setIsFullscreen(false);
    }

    document.addEventListener("keydown", handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

  const sortedPredictions = predictions
    ? Object.entries(predictions).sort((a, b) => b[1] - a[1])
    : [];

  function resetResults() {
    setPredictions(null);
    setActiveBoxes([]);
    setLocalizeErrors({});
    setFocusedPathology(null);
  }

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setBrightness(100);
    setContrast(100);
    setIsFullscreen(false);
  }

  function loadFile(f: File) {
    setError(null);
    setFile(f);
    setSelectedExampleUrl(null);
    resetResults();
    resetView();
    setPreviewUrl(URL.createObjectURL(f));
  }

  async function handleSetDevice(pref: DevicePreference) {
    setError(null);
    try {
      const status = await setDevicePreference(pref);
      setDevice(status);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Configuration error.");
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    if (f) loadFile(f);
  }

  async function handleSelectExample(example: ExampleImage) {
    setError(null);
    setLoadingExample(example.url);
    try {
      const res = await fetch(example.url);
      if (!res.ok) throw new Error("Could not load this example.");
      const blob = await res.blob();
      const filename = example.url.split("/").pop() ?? "example.png";
      const exampleFile = new File([blob], decodeURIComponent(filename), {
        type: blob.type || "image/png",
      });
      loadFile(exampleFile);
      setSelectedExampleUrl(example.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error loading the example.");
    } finally {
      setLoadingExample(null);
    }
  }

  function handleDragOver(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    setIsDraggingOver(true);
  }

  function handleDragLeave(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    setIsDraggingOver(false);
  }

  function handleDrop(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    setIsDraggingOver(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    if (!f.type.startsWith("image/")) {
      setError("The dropped file is not an image.");
      return;
    }
    loadFile(f);
  }

  async function runLocalize(pathology: string, targetFile: File) {
    setLocalizing(pathology);
    setLocalizeErrors((prev) => {
      const next = { ...prev };
      delete next[pathology];
      return next;
    });
    try {
      const result = await localizePathology(targetFile, selectedModel, pathology);
      if (!result.box) {
        setActiveBoxes((prev) => prev.filter((b) => b.pathology !== pathology));
        setLocalizeErrors((prev) => ({ ...prev, [pathology]: "No sufficiently activated region." }));
        return;
      }
      const { box, heatmap } = result;
      setActiveBoxes((prev) => {
        const withoutExisting = prev.filter((b) => b.pathology !== pathology);
        const color = BOX_COLORS[withoutExisting.length % BOX_COLORS.length];
        return [...withoutExisting, { pathology, box, heatmap, color, visible: true }];
      });
      if (heatmap) setFocusedPathology(pathology);
    } catch (e) {
      setLocalizeErrors((prev) => ({
        ...prev,
        [pathology]: e instanceof Error ? e.message : "Error while localizing.",
      }));
    } finally {
      setLocalizing((current) => (current === pathology ? null : current));
    }
  }

  async function handleLocalize(pathology: string) {
    if (!file) return;
    await runLocalize(pathology, file);
  }

  async function handlePredict() {
    if (!file) return;
    const targetFile = file;
    setError(null);
    setLoading(true);
    resetResults();
    try {
      const result = await predictImage(targetFile, selectedModel);
      setPredictions(result.predictions);

      const topPathologies = Object.entries(result.predictions)
        .sort((a, b) => b[1] - a[1])
        .filter(([, score]) => score >= AUTO_LOCALIZE_THRESHOLD)
        .slice(0, AUTO_LOCALIZE_TOP_K)
        .map(([label]) => label);

      for (const pathology of topPathologies) {
        // Sequential on purpose: the backend serializes inference anyway,
        // and this lets boxes/heatmap appear progressively.
        await runLocalize(pathology, targetFile);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error during analysis.");
    } finally {
      setLoading(false);
    }
  }

  function clearBoxes() {
    setActiveBoxes([]);
    setLocalizeErrors({});
    setFocusedPathology(null);
  }

  function toggleBoxVisibility(pathology: string) {
    setActiveBoxes((prev) =>
      prev.map((b) => (b.pathology === pathology ? { ...b, visible: !b.visible } : b))
    );
  }

  function adjustZoom(delta: number) {
    setZoom((z) => clampZoom(z + delta));
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (zoom <= 1) return;
    draggingRef.current = true;
    lastPointRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    const dx = e.clientX - lastPointRef.current.x;
    const dy = e.clientY - lastPointRef.current.y;
    lastPointRef.current = { x: e.clientX, y: e.clientY };
    setPan((p) => ({ x: p.x + dx / zoom, y: p.y + dy / zoom }));
  }

  function handlePointerUp() {
    draggingRef.current = false;
  }

  const dotColor = device?.resolved_device === "cuda" ? "var(--good)" : "var(--accent)";
  const focusedHeatmapUrl = focusedPathology
    ? activeBoxes.find((b) => b.pathology === focusedPathology)?.heatmap ?? null
    : null;

  return (
    <>
      <header>
        <h1>TorchXRayVision</h1>
        <p>Chest X-ray analysis — local inference, CPU or GPU</p>
      </header>

      <main>
        <section
          className={`panel${isDraggingOver ? " drop-active" : ""}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <h2>Settings</h2>

          <label htmlFor="model-select">Model</label>
          <select
            id="model-select"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
          >
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <label>Inference device</label>
          <div className="device-options">
            {DEVICE_LABELS.map(({ key, label }) => (
              <button
                key={key}
                className={device?.device_preference === key ? "active" : ""}
                disabled={key === "gpu" && device ? !device.cuda_available : false}
                title={key === "gpu" && device && !device.cuda_available ? "No CUDA GPU detected" : ""}
                onClick={() => handleSetDevice(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="status-line">
            {device ? (
              <>
                <span className="dot" style={{ background: dotColor }} />
                Using: <b>{device.resolved_device.toUpperCase()}</b>
                {device.cuda_device_name ? ` (${device.cuda_device_name})` : ""} — GPU available:{" "}
                <b>{device.cuda_available ? "yes" : "no"}</b>
              </>
            ) : (
              "Loading status…"
            )}
          </div>

          <label>Examples</label>
          {examples.length === 0 ? (
            <div className="examples-hint">
              No examples yet — drop images into{" "}
              <code>frontend/public/examples/</code>.
            </div>
          ) : (
            <div className="examples-row">
              {examples.map((ex) => (
                <button
                  key={ex.url}
                  type="button"
                  className={`example-thumb${selectedExampleUrl === ex.url ? " active" : ""}`}
                  onClick={() => handleSelectExample(ex)}
                  disabled={loadingExample === ex.url}
                  title={ex.name}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ex.url} alt={ex.name} />
                  {loadingExample === ex.url && <span className="example-spinner" />}
                </button>
              ))}
            </div>
          )}

          <label htmlFor="file-input">Upload, drag &amp; drop, or paste (Ctrl+V) an image</label>
          <input id="file-input" type="file" accept="image/*" onChange={handleFileChange} />

          {previewUrl && (
            <>
              <div
                className={`preview-wrap${isFullscreen ? " fullscreen" : ""}`}
                ref={previewWrapRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
                style={{ cursor: zoom > 1 ? "grab" : "default" }}
              >
                {isFullscreen && (
                  <button
                    type="button"
                    className="fullscreen-close-btn"
                    onClick={() => setIsFullscreen(false)}
                    title="Close fullscreen (Esc)"
                    aria-label="Close fullscreen"
                  >
                    <XIcon />
                  </button>
                )}
                <div
                  className="preview-viewport"
                  style={{ transform: `scale(${zoom}) translate(${pan.x}px, ${pan.y}px)` }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewUrl}
                    alt="Preview"
                    className="preview"
                    draggable={false}
                    style={{ filter: `brightness(${brightness}%) contrast(${contrast}%)` }}
                  />
                  {showHeatmap && focusedHeatmapUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={focusedHeatmapUrl}
                      alt="Grad-CAM heatmap"
                      className="preview-heatmap"
                      draggable={false}
                      style={{ opacity: heatmapOpacity }}
                    />
                  )}
                  {showBoxes &&
                    activeBoxes.filter((b) => b.visible).map((b) => (
                      <div
                        key={b.pathology}
                        className="bbox"
                        style={{
                          left: `${b.box.x * 100}%`,
                          top: `${b.box.y * 100}%`,
                          width: `${b.box.width * 100}%`,
                          height: `${b.box.height * 100}%`,
                          borderColor: b.color,
                        }}
                        title={b.pathology}
                      >
                        <span className="bbox-label" style={{ background: b.color }}>
                          {b.pathology}
                        </span>
                      </div>
                    ))}
                </div>
              </div>

              <div className="viewer-toolbar">
                <button type="button" onClick={() => adjustZoom(-0.25)} disabled={zoom <= MIN_ZOOM}>
                  −
                </button>
                <span className="zoom-label">{Math.round(zoom * 100)}%</span>
                <button type="button" onClick={() => adjustZoom(0.25)} disabled={zoom >= MAX_ZOOM}>
                  +
                </button>
                <button
                  type="button"
                  title={isFullscreen ? "Exit fullscreen" : "View fullscreen"}
                  aria-label={isFullscreen ? "Exit fullscreen" : "View fullscreen"}
                  onClick={() => setIsFullscreen((v) => !v)}
                >
                  {isFullscreen ? <CompressIcon /> : <ExpandIcon />}
                </button>
                <button type="button" className="reset-view-btn" onClick={resetView}>
                  Reset view
                </button>
              </div>

              <div className="sliders">
                <label>Brightness ({brightness}%)</label>
                <input
                  type="range"
                  min={50}
                  max={150}
                  value={brightness}
                  onChange={(e) => setBrightness(Number(e.target.value))}
                />
                <label>Contrast ({contrast}%)</label>
                <input
                  type="range"
                  min={50}
                  max={150}
                  value={contrast}
                  onChange={(e) => setContrast(Number(e.target.value))}
                />
              </div>
            </>
          )}

          {activeBoxes.length > 0 && (
            <div className="heatmap-controls">
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={showBoxes}
                  onChange={(e) => setShowBoxes(e.target.checked)}
                />
                Show bounding boxes
              </label>
              {activeBoxes.some((b) => Boolean(b.heatmap)) && (
                <label className="checkbox-line">
                  <input
                    type="checkbox"
                    checked={showHeatmap}
                    onChange={(e) => setShowHeatmap(e.target.checked)}
                  />
                  Show Grad-CAM heatmap
                </label>
              )}
              {showHeatmap && focusedPathology && (
                <>
                  <label>Heatmap opacity</label>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={heatmapOpacity}
                    onChange={(e) => setHeatmapOpacity(parseFloat(e.target.value))}
                  />
                </>
              )}
            </div>
          )}

          {activeBoxes.length > 0 && (
            <button className="clear-boxes-btn" onClick={clearBoxes}>
              Clear boxes
            </button>
          )}

          <button className="predict-btn" disabled={!file || loading} onClick={handlePredict}>
            {loading ? (
              <>
                <span className="spinner" />
                Analyzing…
              </>
            ) : (
              "Analyze image"
            )}
          </button>

          {error && <div className="error-box">{error}</div>}
          {isDraggingOver && <div className="dropzone-hint">Drop the image here</div>}
        </section>

        <section className="panel">
          <h2>Results</h2>
          {sortedPredictions.length === 0 ? (
            <div className="empty-state">Upload an image and run the analysis to see results.</div>
          ) : (
            <>
              <PredictionsRadarChart predictions={sortedPredictions.slice(0, 8)} />
              <div className="results-list">
                {sortedPredictions.map(([label, prob]) => {
                  const activeEntry = activeBoxes.find((b) => b.pathology === label);
                  const isFocused = focusedPathology === label;
                  return (
                    <div className="bar-row" key={label}>
                      <div className="label-line">
                        <span>
                          {activeEntry && (
                            <span
                              className="bbox-swatch"
                              style={{ background: activeEntry.color, opacity: activeEntry.visible ? 1 : 0.3 }}
                            />
                          )}
                          {label}
                        </span>
                        <span>{(prob * 100).toFixed(1)}%</span>
                      </div>
                      <div className="bar-track">
                        <div
                          className="bar-fill"
                          style={{ width: `${(prob * 100).toFixed(1)}%`, background: barColor(prob) }}
                        />
                      </div>
                      <div className="row-actions">
                        {localizeErrors[label] && <span className="localize-error">{localizeErrors[label]}</span>}
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={localizing === label}
                          onClick={() => handleLocalize(label)}
                          title={activeEntry ? "Relocalize (bounding box)" : "Localize (bounding box)"}
                          aria-label={activeEntry ? "Relocalize (bounding box)" : "Localize (bounding box)"}
                        >
                          {localizing === label ? <SpinnerIcon /> : <CrosshairIcon />}
                        </button>
                        {activeEntry && (
                          <button
                            type="button"
                            className={`icon-btn${activeEntry.visible ? " active" : ""}`}
                            onClick={() => toggleBoxVisibility(label)}
                            title={activeEntry.visible ? "Hide bounding box" : "Show bounding box"}
                            aria-label={activeEntry.visible ? "Hide bounding box" : "Show bounding box"}
                          >
                            <BoxIcon />
                          </button>
                        )}
                        {activeEntry?.heatmap && (
                          <button
                            type="button"
                            className={`icon-btn${isFocused ? " active" : ""}`}
                            onClick={() => setFocusedPathology(isFocused ? null : label)}
                            title={isFocused ? "Hide heatmap" : "View heatmap"}
                            aria-label={isFocused ? "Hide heatmap" : "View heatmap"}
                          >
                            {isFocused ? <EyeOffIcon /> : <EyeIcon />}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </main>
    </>
  );
}
