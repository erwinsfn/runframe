
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./style.css";

const fmtTime = (s) => {
  if (!Number.isFinite(s) || s <= 0) return "—";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);

  return h
    ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
    : `${m}:${String(sec).padStart(2, "0")}`;
};

const fmtPace = (s) => {
  if (!s || !Number.isFinite(s)) return "—";
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
};

const fmtKm = (meters) => {
  if (!Number.isFinite(meters)) return "0.00";
  return (meters / 1000).toFixed(2);
};

function parseGPX(txt) {
  const doc = new DOMParser().parseFromString(txt, "application/xml");

  if (doc.querySelector("parsererror")) {
    throw Error("File GPX tidak valid.");
  }

  const nodes = [...doc.querySelectorAll("trkpt, rtept")];

  if (nodes.length < 2) {
    throw Error("GPX harus memiliki minimal 2 titik GPS.");
  }

  let pts = nodes
    .map((n) => ({
      lat: Number(n.getAttribute("lat")),
      lon: Number(n.getAttribute("lon")),
      ele: Number(n.querySelector("ele")?.textContent) || 0,
      time: n.querySelector("time")?.textContent || null,
    }))
    .filter(
      (p) =>
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lon) &&
        Math.abs(p.lat) <= 90 &&
        Math.abs(p.lon) <= 180
    );

  if (pts.length < 2) {
    throw Error("Koordinat GPS tidak mencukupi.");
  }

  const hav = (a, b) => {
    const R = 6371000;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLon = (b.lon - a.lon) * rad;

    const x =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(a.lat * rad) *
        Math.cos(b.lat * rad) *
        Math.sin(dLon / 2) ** 2;

    return 2 * R * Math.asin(Math.sqrt(x));
  };

  let cumulative = 0;
  let elevationGain = 0;

  pts = pts.map((p, i) => {
    if (i > 0) {
      cumulative += hav(pts[i - 1], p);

      const elevationDiff = p.ele - pts[i - 1].ele;

      if (elevationDiff > 0) {
        elevationGain += elevationDiff;
      }
    }

    return { ...p, d: cumulative };
  });

  const validTimes = pts
    .map((p) => (p.time ? new Date(p.time).getTime() : null))
    .filter(Number.isFinite);

  const hasTime = validTimes.length > 1;

  const seconds = hasTime
    ? Math.max(
        0,
        (validTimes[validTimes.length - 1] - validTimes[0]) / 1000
      )
    : 0;

  return {
    points: pts,
    distance: cumulative,
    duration: seconds,
    pace: cumulative > 0 ? seconds / (cumulative / 1000) : 0,
    elevationGain,
    hasTime,
    name:
      doc.querySelector("metadata > name, trk > name, rte > name, name")
        ?.textContent || "GPX Activity",
  };
}

function App() {
  const [fileName, setFileName] = useState("");
  const [activity, setActivity] = useState(null);
  const [error, setError] = useState("");

  const [duration, setDuration] = useState(30);
  const [style, setStyle] = useState("night");

  // Color settings
  const [backgroundColor, setBackgroundColor] = useState("#0000ff");
  const [routeColor, setRouteColor] = useState("#ffffff");
  const [textColor, setTextColor] = useState("#ffffff");

  const [title, setTitle] = useState("MORNING RUN");
  const [subtitle, setSubtitle] = useState("YOUR RUN.\nYOUR FILM.");

  const [isExport, setIsExport] = useState(false);
  const [progress, setProgress] = useState(0);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [exportResult, setExportResult] = useState(null);

  const mapRef = useRef(null);
  const mapObj = useRef(null);
  const routeLayerRef = useRef(null);

  const previewRef = useRef(null);
  const renderRef = useRef(null);

  const previewFrameRef = useRef(null);
  const previewStartRef = useRef(0);
  const previewProgressRef = useRef(0);
  const activityRef = useRef(activity);

  useEffect(() => {
    activityRef.current = activity;
  }, [activity]);

  // Initialize Leaflet once.
  useEffect(() => {
    if (!mapRef.current || mapObj.current) return;

    const map = L.map(mapRef.current, {
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
    }).setView([-6.2, 106.8], 13);

    L.tileLayer(
      "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
      {
        maxZoom: 19,
        subdomains: "abcd",
        attribution: "© OpenStreetMap © CARTO",
      }
    ).addTo(map);

    mapObj.current = map;
    routeLayerRef.current = L.layerGroup().addTo(map);

    setMapReady(true);

    const resizeId = requestAnimationFrame(() => {
      map.invalidateSize();
    });

    return () => {
      cancelAnimationFrame(resizeId);
      map.remove();

      mapObj.current = null;
      routeLayerRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Draw imported GPX on the live map.
  useEffect(() => {
    const map = mapObj.current;
    const layer = routeLayerRef.current;

    if (!mapReady || !map || !layer) return;

    layer.clearLayers();

    if (!activity || activity.points.length < 2) return;

    const latlngs = activity.points
      .filter(
        (p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)
      )
      .map((p) => [p.lat, p.lon]);

    if (latlngs.length < 2) return;

    const route = L.polyline(latlngs, {
      color: routeColor,
      weight: 5,
      opacity: 1,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(layer);

    L.circleMarker(latlngs[0], {
      radius: 6,
      color: "#101710",
      weight: 2,
      fillColor: routeColor,
      fillOpacity: 1,
    }).addTo(layer);

    L.circleMarker(latlngs[latlngs.length - 1], {
      radius: 6,
      color: "#101710",
      weight: 2,
      fillColor: "#ffffff",
      fillOpacity: 1,
    }).addTo(layer);

    const bounds = route.getBounds();

    if (bounds.isValid()) {
      map.fitBounds(bounds, {
        padding: [35, 35],
        maxZoom: 16,
      });
    }

    const resizeId = requestAnimationFrame(() => {
      map.invalidateSize();

      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          padding: [35, 35],
          maxZoom: 16,
        });
      }
    });

    return () => cancelAnimationFrame(resizeId);
  }, [activity, routeColor, mapReady]);

  // Keep preview synchronized with settings.
  useEffect(() => {
    drawPreview(previewProgress);
  }, [
    activity,
    duration,
    style,
    backgroundColor,
    routeColor,
    textColor,
    title,
    subtitle,
    previewProgress,
  ]);

  useEffect(() => {
    previewProgressRef.current = previewProgress;
  }, [previewProgress]);

  useEffect(() => {
    return () => {
      if (previewFrameRef.current) {
        cancelAnimationFrame(previewFrameRef.current);
      }
    };
  }, []);

  // Release old export URL when replaced or component unmounts.
  useEffect(() => {
    return () => {
      if (exportResult?.url) {
        URL.revokeObjectURL(exportResult.url);
      }
    };
  }, [exportResult]);

  function drawPreview(t) {
    const canvas = previewRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    paint(
      ctx,
      canvas.width,
      canvas.height,
      activityRef.current,
      t,
      style,
      backgroundColor,
      routeColor,
      textColor,
      title,
      subtitle,
      true
    );
  }

  function stopPreview(reset = false) {
    if (previewFrameRef.current) {
      cancelAnimationFrame(previewFrameRef.current);
    }

    previewFrameRef.current = null;
    setIsPreviewPlaying(false);

    if (reset) {
      previewProgressRef.current = 0;
      setPreviewProgress(0);
    }
  }

  function playPreview() {
    if (!activity || isPreviewPlaying) return;

    if (previewProgressRef.current >= 1) {
      previewProgressRef.current = 0;
      setPreviewProgress(0);
    }

    setIsPreviewPlaying(true);

    previewStartRef.current =
      performance.now() -
      previewProgressRef.current * duration * 1000;

    const tick = (now) => {
      const next = Math.min(
        1,
        (now - previewStartRef.current) / (duration * 1000)
      );

      previewProgressRef.current = next;
      setPreviewProgress(next);

      if (next >= 1) {
        previewFrameRef.current = null;
        setIsPreviewPlaying(false);
        return;
      }

      previewFrameRef.current = requestAnimationFrame(tick);
    };

    previewFrameRef.current = requestAnimationFrame(tick);
  }

  function pausePreview() {
    if (previewFrameRef.current) {
      cancelAnimationFrame(previewFrameRef.current);
    }

    previewFrameRef.current = null;
    setIsPreviewPlaying(false);
  }

  const load = async (file) => {
    if (!file) return;

    try {
      stopPreview(true);

      const data = parseGPX(await file.text());

      setActivity(data);
      setFileName(file.name);
      setError("");
      setProgress(0);
      setTitle(data.name.toUpperCase().slice(0, 28));

      if (exportResult?.url) {
        URL.revokeObjectURL(exportResult.url);
      }

      setExportResult(null);
    } catch (e) {
      setError(e.message || "Gagal membaca file GPX.");
      setActivity(null);
      setFileName("");
    }
  };

  async function exportVideo() {
    if (!activity || isExport) return;

    const canvas = renderRef.current;

    if (
      !canvas ||
      !canvas.captureStream ||
      !window.MediaRecorder
    ) {
      setError(
        "Browser tidak mendukung perekaman video. Coba browser terbaru."
      );
      return;
    }

    // Prefer MP4 when supported, otherwise WebM.
    const supportedTypes = [
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];

    const mimeType = supportedTypes.find((type) =>
      MediaRecorder.isTypeSupported(type)
    );

    if (!mimeType) {
      setError(
        "Browser ini tidak menyediakan format video yang bisa direkam."
      );
      return;
    }

    const ctx = canvas.getContext("2d", { alpha: false });

    if (!ctx) {
      setError("Canvas video tidak dapat dibuat.");
      return;
    }

    const fps = 30;
    const totalFrames = duration * fps;
    const stream = canvas.captureStream(fps);

    let recorder;

    try {
      recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 12000000,
      });
    } catch (e) {
      stream.getTracks().forEach((track) => track.stop());
      setError("Encoder video gagal dimulai di browser ini.");
      return;
    }

    const chunks = [];

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };

    recorder.onerror = () => {
      stream.getTracks().forEach((track) => track.stop());
      setIsExport(false);
      setError(
        "Terjadi kesalahan saat merekam video. Silakan coba kembali."
      );
    };

    recorder.onstop = () => {
      const actualType = recorder.mimeType || mimeType;

      const blob = new Blob(chunks, {
        type: actualType,
      });

      stream.getTracks().forEach((track) => track.stop());

      if (!blob.size) {
        setError("Video kosong. Coba export kembali.");
        setIsExport(false);
        return;
      }

      const url = URL.createObjectURL(blob);

      const safeName = (fileName || "RUN")
        .replace(/\.gpx$/i, "")
        .replace(/[^\w-]+/g, "-");

      const extension = actualType.includes("mp4")
        ? "mp4"
        : "webm";

      setExportResult({
        url,
        blob,
        name: `RUNFRAME-${safeName}-${duration}s.${extension}`,
        type: actualType,
      });

      setIsExport(false);
      setProgress(100);
    };

    setError("");

    if (exportResult?.url) {
      URL.revokeObjectURL(exportResult.url);
    }

    setExportResult(null);
    setIsExport(true);
    setProgress(0);

    pausePreview();

    const paintFrame = (t) => {
      paint(
        ctx,
        canvas.width,
        canvas.height,
        activity,
        t,
        style,
        backgroundColor,
        routeColor,
        textColor,
        title,
        subtitle,
        true
      );
    };

    paintFrame(0);

    recorder.start(250);

    try {
      const start = performance.now();

      for (let frame = 0; frame <= totalFrames; frame++) {
        const t = frame / totalFrames;

        paintFrame(t);
        setProgress(Math.round(t * 100));

        const targetTime =
          start + ((frame + 1) * 1000) / fps;

        const wait = Math.max(
          0,
          targetTime - performance.now()
        );

        await new Promise((resolve) =>
          setTimeout(resolve, wait)
        );
      }

      if (recorder.state !== "inactive") {
        recorder.stop();
      }
    } catch (e) {
      if (recorder.state !== "inactive") {
        recorder.stop();
      }

      stream.getTracks().forEach((track) => track.stop());

      setIsExport(false);
      setError("Export video gagal. Silakan coba kembali.");
    }
  }

  async function saveExport() {
    if (!exportResult) return;

    try {
      const file = new File(
        [exportResult.blob],
        exportResult.name,
        { type: exportResult.type }
      );

      // Native share/save menu on supported mobile devices.
      if (
        navigator.share &&
        navigator.canShare &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          files: [file],
          title: "Runframe video",
        });

        return;
      }
    } catch (e) {
      if (e?.name === "AbortError") return;
    }

    // Browser download fallback.
    const a = document.createElement("a");

    a.href = exportResult.url;
    a.download = exportResult.name;
    a.rel = "noopener";

    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  const backgroundPresets = [
    "#0000ff",
    "#ff00ff",
    "#ff0000",
    "#00ffff",
    "#ffff00",
  ];

  const colorPresets = [
    "#ffffff",
    "#00ffff",
    "#ffff00",
    "#ff4d4d",
    "#ff00ff",
    "#b9ff36",
  ];

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#">
          <span className="brandmark">R</span>
          <span>
            RUN<span className="lime">FRAME</span>
          </span>
        </a>

        <div className="top-right">
          <span className="badge">
            <i /> GPX VIDEO STUDIO
          </span>

          <button
            className="ghost"
            onClick={() =>
              document.getElementById("file").click()
            }
          >
            ＋ Import GPX
          </button>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="eyebrow">
            RUNFRAME STUDIO <span>•</span> VERSION 1.0
          </div>

          <h1>
            Your run.
            <br />
            <em>Your film.</em>
          </h1>

          <p>
            Turn your GPS activity into a cinematic running recap.
            <br />
            Made for runners, built for creators.
          </p>
        </section>

        <div className="workspace">
          <section className="panel editor">
            <div className="panel-head">
              <div>
                <small>01 / ACTIVITY</small>
                <h2>Import your run</h2>
              </div>
              <span className="step">GPX</span>
            </div>

            <label className="upload" htmlFor="file">
              <div className="upload-icon">↥</div>
              <b>{fileName || "Drop GPX file here"}</b>
              <span>or browse files · GPX format</span>

              <input
                id="file"
                type="file"
                accept=".gpx,application/gpx+xml,application/xml,text/xml"
                onChange={(e) => load(e.target.files?.[0])}
              />
            </label>

            {error && <div className="error">{error}</div>}

            {activity && (
              <div className="activity-chip">
                <span className="check">✓</span>

                <div>
                  <b>{fileName}</b>
                  <small>
                    {activity.points.length.toLocaleString()} GPS points loaded
                  </small>
                </div>

                <button
                  onClick={() => {
                    stopPreview(true);
                    setActivity(null);
                    setFileName("");
                    setProgress(0);
                    setError("");

                    if (exportResult?.url) {
                      URL.revokeObjectURL(exportResult.url);
                    }

                    setExportResult(null);
                  }}
                >
                  ×
                </button>
              </div>
            )}

            <div className="divider" />

            <div className="panel-head">
              <div>
                <small>02 / VIDEO</small>
                <h2>Film settings</h2>
              </div>
            </div>

            <div className="field">
              <label>Duration</label>

              <div className="choice">
                {[10, 15, 30, 45, 60].map((n) => (
                  <button
                    key={n}
                    className={duration === n ? "selected" : ""}
                    onClick={() => {
                      setDuration(n);

                      if (isPreviewPlaying) {
                        pausePreview();
                      }
                    }}
                  >
                    {n}s
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label>Visual style</label>

              <div className="style-cards">
                <button
                  className={style === "night" ? "active" : ""}
                  onClick={() => setStyle("night")}
                >
                  <span className="swatch night" />
                  <b>Night mode</b>
                  <small>Dark cinematic</small>
                </button>

                <button
                  className={style === "light" ? "active" : ""}
                  onClick={() => setStyle("light")}
                >
                  <span className="swatch light" />
                  <b>Clean</b>
                  <small>Minimal bright</small>
                </button>
              </div>
            </div>

            {/* CHROMA BACKGROUND */}
            <div className="field color-setting">
              <label>Chroma background</label>

              <div className="color-row">
                <div className="colors">
                  {backgroundPresets.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Background ${c}`}
                      className={
                        backgroundColor === c ? "chosen" : ""
                      }
                      style={{ background: c }}
                      onClick={() => setBackgroundColor(c)}
                    />
                  ))}
                </div>

                <input
                  className="color-picker"
                  type="color"
                  value={backgroundColor}
                  aria-label="Custom chroma background"
                  onChange={(e) =>
                    setBackgroundColor(e.target.value)
                  }
                />
              </div>

              <small className="field-note">
                Solid chroma color · default blue
              </small>
            </div>

            {/* ROUTE COLOR */}
            <div className="field color-setting">
              <label>Route color</label>

              <div className="color-row">
                <div className="colors">
                  {colorPresets.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Route ${c}`}
                      className={
                        routeColor === c ? "chosen" : ""
                      }
                      style={{ background: c }}
                      onClick={() => setRouteColor(c)}
                    />
                  ))}
                </div>

                <input
                  className="color-picker"
                  type="color"
                  value={routeColor}
                  aria-label="Custom route color"
                  onChange={(e) =>
                    setRouteColor(e.target.value)
                  }
                />
              </div>
            </div>

            {/* TEXT COLOR */}
            <div className="field color-setting">
              <label>Text & statistics color</label>

              <div className="color-row">
                <div className="colors">
                  {colorPresets.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Text ${c}`}
                      className={
                        textColor === c ? "chosen" : ""
                      }
                      style={{ background: c }}
                      onClick={() => setTextColor(c)}
                    />
                  ))}
                </div>

                <input
                  className="color-picker"
                  type="color"
                  value={textColor}
                  aria-label="Custom text color"
                  onChange={(e) =>
                    setTextColor(e.target.value)
                  }
                />
              </div>
            </div>

            <div className="field">
              <label>Video title</label>

              <input
                value={title}
                onChange={(e) =>
                  setTitle(e.target.value.slice(0, 30))
                }
                maxLength={30}
              />
            </div>

            <div className="field">
              <label>Tagline</label>

              <input
                value={subtitle}
                onChange={(e) =>
                  setSubtitle(e.target.value.slice(0, 40))
                }
                maxLength={40}
              />
            </div>

            <div className="field">
              <label>Export format</label>

              <div className="format-note">
                MP4 if supported · WebM fallback
              </div>

              <small className="field-note">
                Solid chroma video · no transparency · no glow
              </small>
            </div>

            <button
              className="export"
              disabled={!activity || isExport}
              onClick={exportVideo}
            >
              {isExport ? (
                <>
                  <span className="spin" />
                  Rendering {progress}%
                </>
              ) : (
                <>✦ &nbsp;Export Chroma Video</>
              )}
            </button>

            {isExport && (
              <div className="progress">
                <span style={{ width: `${progress}%` }} />
              </div>
            )}

            {exportResult && !isExport && (
              <div className="export-ready">
                <b>✓ Video siap disimpan</b>
                <small>{exportResult.name}</small>

                <button
                  className="save-video"
                  onClick={saveExport}
                >
                  ↓ &nbsp;Save / Share Video
                </button>
              </div>
            )}

            <p className="privacy">
              🔒 Your GPX stays in this browser.
              <br />
              Video renders locally · Chroma Key
            </p>
          </section>

          <section className="preview-panel">
            <div className="preview-header">
              <div>
                <small>03 / PREVIEW</small>
                <h2>Video composition</h2>
              </div>

              <span className="ratio">9:16 · 1080P</span>
            </div>

            <div className="preview-wrap">
              <div
                className="video-frame"
                style={{ background: backgroundColor }}
              >
                <canvas
                  ref={previewRef}
                  width="360"
                  height="640"
                />
                <div className="frame-label">PREVIEW</div>
              </div>
            </div>

            <div className="preview-controls">
              <button
                className="preview-play"
                disabled={!activity || isPreviewPlaying}
                onClick={playPreview}
              >
                ▶ Play
              </button>

              <button
                disabled={!activity || !isPreviewPlaying}
                onClick={pausePreview}
              >
                Ⅱ Pause
              </button>

              <button
                disabled={!activity}
                onClick={() => stopPreview(true)}
              >
                ↺ Reset
              </button>

              <div className="preview-track">
                <span
                  style={{
                    width: `${previewProgress * 100}%`,
                  }}
                />
              </div>

              <small>
                {Math.round(previewProgress * duration)}s / {duration}s
              </small>
            </div>

            <div className="stats-row">
              {[
                [
                  "DISTANCE",
                  activity ? fmtKm(activity.distance) + " km" : "—",
                ],
                [
                  "DURATION",
                  activity ? fmtTime(activity.duration) : "—",
                ],
                [
                  "AVG PACE",
                  activity ? fmtPace(activity.pace) + "/km" : "—",
                ],
                [
                  "ELEVATION",
                  activity
                    ? Math.round(activity.elevationGain) + " m"
                    : "—",
                ],
              ].map(([label, val]) => (
                <div className="stat" key={label}>
                  <small>{label}</small>
                  <b>{val}</b>
                </div>
              ))}
            </div>

            <div className="mapbox">
              <div className="map-head">
                <b>Route overview</b>
                <span>LIVE MAP</span>
              </div>

              <div ref={mapRef} className="map" />

              <div className="map-foot">
                {activity
                  ? `${activity.points[0].lat.toFixed(4)}, ${activity.points[0].lon.toFixed(4)} · ${activity.points.length} points · route color = ${routeColor}`
                  : "Import GPX to view your route"}
              </div>
            </div>
          </section>
        </div>

        <footer>
          <span>RUNFRAME © 2026</span>
          <span>BUILT FOR THE RUNNING COMMUNITY</span>
        </footer>
      </main>

      <canvas
        ref={renderRef}
        width="1080"
        height="1920"
        className="hidden-canvas"
      />
    </div>
  );
}

// Draw chroma background, route, text and statistics.
function paint(
  ctx,
  w,
  h,
  a,
  t,
  theme,
  backgroundColor,
  routeColor,
  textColor,
  title,
  subtitle,
  showHead = true
) {
  // Solid chroma background.
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, w, h);

  ctx.save();

  ctx.textAlign = "left";
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;

  // Header.
  ctx.fillStyle = textColor;
  ctx.font = `700 ${w * 0.033}px Arial`;
  ctx.fillText(
    "RUNFRAME / GPS RUN FILM",
    w * 0.075,
    h * 0.08
  );

  ctx.fillStyle = textColor;
  ctx.font = `${theme === "light" ? 700 : 800} ${w * 0.085}px Arial`;
  ctx.fillText(
    (title || "YOUR RUN").toUpperCase(),
    w * 0.075,
    h * 0.14
  );

  ctx.fillStyle = textColor;
  ctx.font = `500 ${w * 0.035}px Arial`;

  const subtitleLines = (
    subtitle || "YOUR RUN. YOUR FILM."
  ).split("\n");

  subtitleLines.slice(0, 2).forEach((line, index) => {
    ctx.fillText(
      line.toUpperCase(),
      w * 0.075,
      h * (0.17 + index * 0.04)
    );
  });

  ctx.restore();

  // Animated route.
  if (a && a.points.length > 1 && t > 0) {
    const pts = a.points;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const p of pts) {
      minX = Math.min(minX, p.lon);
      maxX = Math.max(maxX, p.lon);
      minY = Math.min(minY, p.lat);
      maxY = Math.max(maxY, p.lat);
    }

    const pad = w * 0.17;
    const top = h * 0.23;
    const bottom = h * 0.68;

    const usableW = w - pad * 2;
    const usableH = bottom - top;

    const cos = Math.cos(
      ((minY + maxY) / 2) * Math.PI / 180
    );

    const dx = (maxX - minX) * cos || 1e-7;
    const dy = maxY - minY || 1e-7;

    const scale = Math.min(
      usableW / dx,
      usableH / dy
    );

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const xy = (p) => [
      w / 2 + (p.lon - cx) * cos * scale,
      h * 0.455 - (p.lat - cy) * scale,
    ];

    const targetDistance =
      a.distance * Math.min(1, Math.max(0, t));

    let idx = 0;

    while (
      idx < pts.length - 1 &&
      pts[idx + 1].d <= targetDistance
    ) {
      idx++;
    }

    const previous = pts[idx];
    const next = pts[Math.min(idx + 1, pts.length - 1)];

    const segmentDistance = next.d - previous.d;

    const ratio =
      segmentDistance > 0
        ? Math.max(
            0,
            Math.min(
              1,
              (targetDistance - previous.d) / segmentDistance
            )
          )
        : 0;

    const currentPoint = {
      lat:
        previous.lat +
        (next.lat - previous.lat) * ratio,
      lon:
        previous.lon +
        (next.lon - previous.lon) * ratio,
    };

    const currentXY = xy(currentPoint);

    // Route stroke, without glow or shadow.
    ctx.save();

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();

    const firstXY = xy(pts[0]);

    ctx.moveTo(firstXY[0], firstXY[1]);

    for (let i = 1; i <= idx; i++) {
      const p = xy(pts[i]);
      ctx.lineTo(p[0], p[1]);
    }

    ctx.lineTo(currentXY[0], currentXY[1]);

    ctx.strokeStyle = routeColor;
    ctx.lineWidth = w * 0.013;
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.stroke();

    ctx.restore();

    // Moving route head.
    if (showHead && t > 0) {
      ctx.save();
      ctx.beginPath();

      ctx.arc(
        currentXY[0],
        currentXY[1],
        w * 0.018,
        0,
        Math.PI * 2
      );

      ctx.fillStyle = routeColor;
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.fill();

      ctx.restore();
    }
  }

  // Running statistics.
  const distance = a
    ? (a.distance / 1000) * t
    : 0;

  const elapsed = a
    ? a.duration * t
    : 0;

  const pace = a?.pace ?? 0;
  const cardY = h * 0.745;

  ctx.save();

  // Outline only. No panel fill.
  ctx.strokeStyle = routeColor;
  ctx.lineWidth = w * 0.002;

  roundStroke(
    ctx,
    w * 0.07,
    cardY,
    w * 0.86,
    h * 0.16,
    w * 0.025
  );

  // Labels.
  ctx.fillStyle = textColor;
  ctx.font = `600 ${w * 0.027}px Arial`;
  ctx.textAlign = "left";

  ctx.fillText(
    "DISTANCE",
    w * 0.105,
    cardY + h * 0.045
  );

  ctx.fillText(
    "TIME",
    w * 0.55,
    cardY + h * 0.045
  );

  // Distance.
  ctx.fillStyle = textColor;
  ctx.font = `800 ${w * 0.095}px Arial`;

  ctx.fillText(
    distance.toFixed(2),
    w * 0.105,
    cardY + h * 0.095
  );

  // Time.
  ctx.font = `800 ${w * 0.075}px Arial`;

  ctx.fillText(
    fmtTime(elapsed),
    w * 0.55,
    cardY + h * 0.095
  );

  // Units.
  ctx.fillStyle = textColor;
  ctx.font = `600 ${w * 0.027}px Arial`;

  ctx.fillText(
    "KM",
    w * 0.105,
    cardY + h * 0.12
  );

  ctx.fillText(
    "AVG PACE",
    w * 0.105,
    cardY + h * 0.145
  );

  // Pace.
  ctx.fillStyle = textColor;
  ctx.font = `700 ${w * 0.04}px Arial`;

  ctx.fillText(
    a ? fmtPace(pace) + " /KM" : "—",
    w * 0.3,
    cardY + h * 0.145
  );

  // Footer line.
  ctx.fillStyle = routeColor;

  ctx.fillRect(
    w * 0.075,
    h * 0.94,
    w * 0.85,
    h * 0.004
  );

  // Footer text.
  ctx.fillStyle = textColor;
  ctx.font = `600 ${w * 0.026}px Arial`;
  ctx.textAlign = "left";

  ctx.fillText(
    "YOUR RUN. YOUR ROUTE. YOUR STORY.",
    w * 0.075,
    h * 0.97
  );

  ctx.textAlign = "right";

  ctx.fillText(
    "RUNFRAME",
    w * 0.925,
    h * 0.97
  );

  ctx.restore();
}

function roundStroke(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.stroke();
}

createRoot(document.getElementById("root")).render(<App />);
