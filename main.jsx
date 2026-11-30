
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
      if (elevationDiff > 0) elevationGain += elevationDiff;
    }

    return {
      ...p,
      d: cumulative,
    };
  });

  const validTimes = pts
    .map((p) => p.time ? new Date(p.time).getTime() : null)
    .filter(Number.isFinite);

  const hasTime = validTimes.length > 1;

  const seconds = hasTime
    ? Math.max(0, (validTimes[validTimes.length - 1] - validTimes[0]) / 1000)
    : 0;

  return {
    points: pts,
    distance: cumulative,
    duration: seconds,
    pace: cumulative > 0 ? seconds / (cumulative / 1000) : 0,
    elevationGain,
    hasTime,
    name: doc.querySelector("name")?.textContent || "GPX Activity",
  };
}

function App() {
  const [fileName, setFileName] = useState("");
  const [activity, setActivity] = useState(null);
  const [error, setError] = useState("");
  const [duration, setDuration] = useState(30);
  const [style, setStyle] = useState("night");
  const [accent, setAccent] = useState("#b9ff36");
  const [title, setTitle] = useState("MORNING RUN");
  const [subtitle, setSubtitle] = useState("YOUR RUN.\nYOUR FILM.");
  const [isExport, setIsExport] = useState(false);
  const [progress, setProgress] = useState(0);
  const [exportFormat, setExportFormat] = useState("auto");

  const mapRef = useRef(null);
  const mapObj = useRef(null);
  const routeLayerRef = useRef(null);

  const previewRef = useRef(null);
  const renderRef = useRef(null);
  const activityRef = useRef(activity);

  useEffect(() => {
    activityRef.current = activity;
  }, [activity]);

  // Initialize map
  useEffect(() => {
    if (!mapRef.current || mapObj.current) return;

    const map = L.map(mapRef.current, {
      zoomControl: false,
      attributionControl: false,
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

    return () => {
      map.remove();
      mapObj.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  // Update route map
  useEffect(() => {
    const map = mapObj.current;
    const layer = routeLayerRef.current;

    if (!map || !layer) return;

    layer.clearLayers();

    if (!activity) return;

    const latlng = activity.points.map((p) => [p.lat, p.lon]);

    const route = L.polyline(latlng, {
      color: accent,
      weight: 5,
      opacity: 0.95,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(layer);

    map.fitBounds(route.getBounds(), {
      padding: [35, 35],
    });

    setTimeout(() => map.invalidateSize(), 100);
  }, [activity, accent]);

  // Preview displays the completed composition without route dots.
  useEffect(() => {
    drawPreview();
  }, [activity, duration, style, accent, title, subtitle]);

  function drawPreview() {
    const canvas = previewRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");

    paint(
      ctx,
      canvas.width,
      canvas.height,
      activityRef.current,
      1,
      style,
      accent,
      title,
      subtitle,
      false
    );
  }

  const load = async (file) => {
    if (!file) return;

    try {
      const data = parseGPX(await file.text());

      setActivity(data);
      setFileName(file.name);
      setError("");
      setProgress(0);
      setTitle(data.name.toUpperCase().slice(0, 28));
    } catch (e) {
      setError(e.message || "Gagal membaca file GPX.");
      setActivity(null);
      setFileName("");
    }
  };

  async function exportVideo() {
    if (!activity || isExport) return;

    const canvas = renderRef.current;

    if (!canvas || !canvas.captureStream || !window.MediaRecorder) {
      setError("Browser tidak mendukung fitur video recording.");
      return;
    }

    const ctx = canvas.getContext("2d");
    const fps = 30;
    const total = duration * fps;
    const stream = canvas.captureStream(fps);

    let mime = "";

    if (
      exportFormat === "mp4" &&
      MediaRecorder.isTypeSupported("video/mp4")
    ) {
      mime = "video/mp4";
    } else if (exportFormat === "auto") {
      mime = MediaRecorder.isTypeSupported("video/mp4")
        ? "video/mp4"
        : MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
          ? "video/webm;codecs=vp9"
          : "video/webm";
    } else {
      mime = "video/webm";
    }

    if (!MediaRecorder.isTypeSupported(mime)) {
      mime = "video/webm";
    }

    let recorder;

    try {
      recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 8000000,
      });
    } catch (e) {
      stream.getTracks().forEach((track) => track.stop());
      setError("Format video tidak didukung browser ini.");
      return;
    }

    const chunks = [];

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };

    recorder.onerror = () => {
      setIsExport(false);
      setError("Terjadi kesalahan saat merekam video.");
      stream.getTracks().forEach((track) => track.stop());
    };

    recorder.onstop = () => {
      const blob = new Blob(chunks, {
        type: recorder.mimeType,
      });

      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      a.href = url;
      a.download = `RUNFRAME-${fileName.replace(/\.gpx$/i, "") || "RUN"}-${duration}s.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();

      setTimeout(() => URL.revokeObjectURL(url), 3000);

      stream.getTracks().forEach((track) => track.stop());

      setIsExport(false);
      setProgress(100);
    };

    setError("");
    setIsExport(true);
    setProgress(0);

    // First frame: transparent background and no route.
    paint(ctx, canvas.width, canvas.height, activity, 0, style, accent, title, subtitle, true);

    recorder.start(250);

    try {
      for (let i = 0; i <= total; i++) {
        const t = i / total;

        paint(
          ctx,
          canvas.width,
          canvas.height,
          activity,
          t,
          style,
          accent,
          title,
          subtitle,
          true
        );

        setProgress(Math.round(t * 100));

        await new Promise((resolve) =>
          setTimeout(resolve, 1000 / fps)
        );
      }

      recorder.stop();
    } catch (e) {
      if (recorder.state !== "inactive") recorder.stop();

      stream.getTracks().forEach((track) => track.stop());

      setIsExport(false);
      setError("Export video gagal.");
    }
  }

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
            onClick={() => document.getElementById("file").click()}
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
                    setActivity(null);
                    setFileName("");
                    setProgress(0);
                    setError("");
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
                    onClick={() => setDuration(n)}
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

            <div className="field">
              <label>Accent color</label>

              <div className="colors">
                {["#b9ff36", "#55d9ff", "#ff735c", "#c69cff", "#ffffff"].map((c) => (
                  <button
                    key={c}
                    className={accent === c ? "chosen" : ""}
                    style={{ background: c }}
                    onClick={() => setAccent(c)}
                  />
                ))}
              </div>
            </div>

            <div className="field">
              <label>Video title</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value.slice(0, 30))}
                maxLength={30}
              />
            </div>

            <div className="field">
              <label>Tagline</label>
              <input
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value.slice(0, 40))}
                maxLength={40}
              />
            </div>

            <div className="field">
              <label>Export format</label>
              <select
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value)}
              >
                <option value="auto">Auto (recommended)</option>
                <option value="mp4">MP4 (if supported)</option>
                <option value="webm">WebM</option>
              </select>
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
                <>✦ &nbsp;Export video</>
              )}
            </button>

            {isExport && (
              <div className="progress">
                <span style={{ width: `${progress}%` }} />
              </div>
            )}

            <p className="privacy">
              🔒 Your GPX stays in this browser.
              <br />
              Video renders locally.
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
              <div className="video-frame">
                <canvas
                  ref={previewRef}
                  width="360"
                  height="640"
                />
                <div className="frame-label">PREVIEW</div>
              </div>
            </div>

            <div className="stats-row">
              {[
                ["DISTANCE", activity ? fmtKm(activity.distance) + " km" : "—"],
                ["DURATION", activity ? fmtTime(activity.duration) : "—"],
                ["AVG PACE", activity ? fmtPace(activity.pace) + "/km" : "—"],
                ["ELEVATION", activity ? Math.round(activity.elevationGain) + " m" : "—"],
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
                  ? `${activity.points[0].lat.toFixed(4)}, ${activity.points[0].lon.toFixed(4)} · ${activity.points.length} points`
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

// TRANSPARENT CANVAS + PROGRESSIVE ROUTE DRAWING
function paint(ctx, w, h, a, t, theme, accent, title, subtitle, showHead = true) {
  const light = theme === "light";
  const fg = light ? "#151914" : "#f4f7f1";
  const muted = light ? "#747a72" : "#a2ada3";
  const bg = light ? "#f5f5f0" : "#080c0a";

  // Clear canvas. Do not paint a background, gradient, or grid.
  ctx.clearRect(0, 0, w, h);

  ctx.save();

  // Header
  ctx.textAlign = "left";
  ctx.shadowColor = light
    ? "rgba(255,255,255,0.8)"
    : "rgba(0,0,0,0.7)";
  ctx.shadowBlur = w * 0.012;

  ctx.fillStyle = accent;
  ctx.font = `700 ${w * 0.033}px Arial`;
  ctx.fillText("RUNFRAME / GPS RUN FILM", w * 0.075, h * 0.08);

  ctx.fillStyle = fg;
  ctx.font = `800 ${w * 0.085}px Arial`;
  ctx.fillText((title || "YOUR RUN").toUpperCase(), w * 0.075, h * 0.14);

  ctx.fillStyle = muted;
  ctx.font = `500 ${w * 0.035}px Arial`;

  const subtitleLines = (subtitle || "YOUR RUN. YOUR FILM.").split("\n");
  subtitleLines.slice(0, 2).forEach((line, index) => {
    ctx.fillText(line.toUpperCase(), w * 0.075, h * (0.17 + index * 0.04));
  });

  ctx.restore();

  // Route: only draw the portion reached by animation.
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

    const cos = Math.cos(((minY + maxY) / 2) * Math.PI / 180);
    const dx = (maxX - minX) * cos || 1e-7;
    const dy = maxY - minY || 1e-7;
    const scale = Math.min(usableW / dx, usableH / dy);

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const xy = (p) => [
      w / 2 + (p.lon - cx) * cos * scale,
      h * 0.455 - (p.lat - cy) * scale,
    ];

    const targetDistance = a.distance * Math.min(1, Math.max(0, t));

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
    const ratio = segmentDistance > 0
      ? Math.max(0, Math.min(1, (targetDistance - previous.d) / segmentDistance))
      : 0;

    const currentPoint = {
      lat: previous.lat + (next.lat - previous.lat) * ratio,
      lon: previous.lon + (next.lon - previous.lon) * ratio,
    };

    const currentXY = xy(currentPoint);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // No muted full-route line underneath.
    // Only the animated segment is visible.
    ctx.beginPath();

    const firstXY = xy(pts[0]);
    ctx.moveTo(firstXY[0], firstXY[1]);

    for (let i = 1; i <= idx; i++) {
      const p = xy(pts[i]);
      ctx.lineTo(p[0], p[1]);
    }

    ctx.lineTo(currentXY[0], currentXY[1]);

    ctx.strokeStyle = accent;
    ctx.lineWidth = w * 0.013;
    ctx.shadowColor = accent;
    ctx.shadowBlur = w * 0.025;
    ctx.stroke();

    ctx.restore();

    // Only one moving endpoint marker during export.
    // Preview shows the completed line without any route dots.
    if (showHead && t > 0) {
      ctx.save();

      ctx.beginPath();
      ctx.arc(currentXY[0], currentXY[1], w * 0.018, 0, Math.PI * 2);

      ctx.fillStyle = accent;
      ctx.shadowColor = accent;
      ctx.shadowBlur = w * 0.025;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(currentXY[0], currentXY[1], w * 0.008, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();

      ctx.restore();
    }
  }

  // Statistics overlay
  const distance = a ? (a.distance / 1000) * t : 0;
  const elapsed = a ? a.duration * t : 0;
  const pace = a?.pace ?? 0;
  const cardY = h * 0.745;

  ctx.save();

  // A translucent statistics card, not a full-frame background.
  ctx.fillStyle = light
    ? "rgba(255,255,255,0.76)"
    : "rgba(8,12,10,0.48)";

  round(ctx, w * 0.07, cardY, w * 0.86, h * 0.16, w * 0.025);

  ctx.fillStyle = muted;
  ctx.font = `600 ${w * 0.027}px Arial`;
  ctx.textAlign = "left";

  ctx.fillText("DISTANCE", w * 0.105, cardY + h * 0.045);
  ctx.fillText("TIME", w * 0.55, cardY + h * 0.045);

  ctx.fillStyle = fg;
  ctx.font = `800 ${w * 0.095}px Arial`;
  ctx.fillText(distance.toFixed(2), w * 0.105, cardY + h * 0.095);

  ctx.font = `800 ${w * 0.075}px Arial`;
  ctx.fillText(fmtTime(elapsed), w * 0.55, cardY + h * 0.095);

  ctx.fillStyle = muted;
  ctx.font = `600 ${w * 0.027}px Arial`;
  ctx.fillText("KM", w * 0.105, cardY + h * 0.12);
  ctx.fillText("AVG PACE", w * 0.105, cardY + h * 0.145);

  ctx.fillStyle = fg;
  ctx.font = `700 ${w * 0.04}px Arial`;
  ctx.fillText(a ? fmtPace(pace) + " /KM" : "—", w * 0.3, cardY + h * 0.145);

  // Footer accent line and text
  ctx.fillStyle = accent;
  ctx.fillRect(w * 0.075, h * 0.94, w * 0.85, h * 0.004);

  ctx.fillStyle = muted;
  ctx.font = `600 ${w * 0.026}px Arial`;
  ctx.textAlign = "left";
  ctx.fillText("YOUR RUN. YOUR ROUTE. YOUR STORY.", w * 0.075, h * 0.97);

  ctx.textAlign = "right";
  ctx.fillText("RUNFRAME", w * 0.925, h * 0.97);

  ctx.restore();
}

function round(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

createRoot(document.getElementById("root")).render(<App />);
