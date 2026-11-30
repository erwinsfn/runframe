
import React, { useState, useEffect, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./style.css";

function fmtTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  return h > 0
    ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function fmtPace(secondsPerKm) {
  if (!Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return "--:--";
  const min = Math.floor(secondsPerKm / 60);
  const sec = Math.floor(secondsPerKm % 60);
  return `${min}:${String(sec).padStart(2, "0")}`;
}

function fmtKm(meters) {
  return (meters / 1000).toFixed(2);
}

function haversine(a, b) {
  const R = 6371000;
  const rad = (v) => (v * Math.PI) / 180;

  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);

  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) *
      Math.cos(rad(b.lat)) *
      Math.sin(dLon / 2) ** 2;

  return 2 * R * Math.asin(Math.sqrt(x));
}

function parseGPX(xmlText) {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, "application/xml");

  if (xml.querySelector("parsererror")) {
    throw new Error("File GPX tidak valid.");
  }

  const nodes = [
    ...xml.querySelectorAll("trkpt"),
    ...xml.querySelectorAll("rtept"),
  ];

  if (!nodes.length) {
    throw new Error("Tidak ditemukan titik koordinat dalam file GPX.");
  }

  const points = nodes
    .map((node) => {
      const lat = Number(node.getAttribute("lat"));
      const lon = Number(node.getAttribute("lon"));
      const ele = Number(node.querySelector("ele")?.textContent);
      const timeText = node.querySelector("time")?.textContent;

      return {
        lat,
        lon,
        ele: Number.isFinite(ele) ? ele : 0,
        time: timeText ? new Date(timeText).getTime() : null,
      };
    })
    .filter(
      (point) =>
        Number.isFinite(point.lat) &&
        Number.isFinite(point.lon) &&
        Math.abs(point.lat) <= 90 &&
        Math.abs(point.lon) <= 180
    );

  if (points.length < 2) {
    throw new Error("Data koordinat GPX terlalu sedikit.");
  }

  let distance = 0;
  let elevationGain = 0;

  points[0].distance = 0;

  for (let i = 1; i < points.length; i++) {
    const segment = haversine(points[i - 1], points[i]);

    distance += segment;
    points[i].distance = distance;

    const elevationDiff = points[i].ele - points[i - 1].ele;

    if (elevationDiff > 0) {
      elevationGain += elevationDiff;
    }
  }

  const validTimes = points
    .map((point) => point.time)
    .filter((time) => Number.isFinite(time));

  let duration = 0;

  if (validTimes.length >= 2) {
    duration = Math.max(
      0,
      (validTimes[validTimes.length - 1] - validTimes[0]) / 1000
    );
  }

  const pace = distance > 0 && duration > 0
    ? duration / (distance / 1000)
    : 0;

  return {
    points,
    distance,
    duration,
    pace,
    elevationGain,
  };
}

function interpolatePoint(points, progress) {
  if (!points.length) return null;

  const totalDistance = points[points.length - 1].distance;
  const targetDistance = totalDistance * progress;

  let low = 0;
  let high = points.length - 1;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);

    if (points[mid].distance < targetDistance) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  const current = points[low];
  const previous = points[Math.max(0, low - 1)];

  const span = current.distance - previous.distance;
  const ratio = span > 0
    ? (targetDistance - previous.distance) / span
    : 0;

  return {
    lat: previous.lat + (current.lat - previous.lat) * ratio,
    lon: previous.lon + (current.lon - previous.lon) * ratio,
  };
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function Runframe() {
  const [activity, setActivity] = useState(null);
  const [fileName, setFileName] = useState("");
  const [title, setTitle] = useState("MY RUN");
  const [subtitle, setSubtitle] = useState("EVERY STEP COUNTS");
  const [duration, setDuration] = useState(30);
  const [accent, setAccent] = useState("#ffffff");
  const [style, setStyle] = useState("minimal");
  const [progress, setProgress] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportFormat, setExportFormat] = useState("webm");
  const [error, setError] = useState("");
  const [exportMessage, setExportMessage] = useState("");

  const canvasRef = useRef(null);
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const animationRef = useRef(null);
  const startTimeRef = useRef(null);

  const width = 1080;
  const height = 1920;

  const paint = useCallback(
    (currentProgress) => {
      const canvas = canvasRef.current;
      if (!canvas || !activity) return;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const points = activity.points;
      const totalDistance = activity.distance;

      // Bersihkan canvas tanpa menggambar background.
      // Area kosong tetap transparan.
      ctx.clearRect(0, 0, width, height);

      if (!points || points.length < 2) return;

      const padding = 110;

      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLon = Infinity;
      let maxLon = -Infinity;

      for (const point of points) {
        minLat = Math.min(minLat, point.lat);
        maxLat = Math.max(maxLat, point.lat);
        minLon = Math.min(minLon, point.lon);
        maxLon = Math.max(maxLon, point.lon);
      }

      const latRange = Math.max(maxLat - minLat, 0.00001);
      const lonRange = Math.max(maxLon - minLon, 0.00001);

      const mapWidth = width - padding * 2;
      const mapHeight = height * 0.55;

      const scale = Math.min(
        mapWidth / lonRange,
        mapHeight / latRange
      );

      const centerX = width / 2;
      const centerY = height * 0.45;

      const project = (point) => ({
        x: centerX + (point.lon - (minLon + maxLon) / 2) * scale,
        y: centerY - (point.lat - (minLat + maxLat) / 2) * scale,
      });

      const targetDistance = totalDistance * currentProgress;

      // Cari titik terakhir yang sudah dilewati animasi.
      let lastIndex = 0;

      while (
        lastIndex < points.length - 1 &&
        points[lastIndex + 1].distance <= targetDistance
      ) {
        lastIndex++;
      }

      const visiblePoints = points.slice(0, lastIndex + 1);

      const currentPoint = interpolatePoint(
        points,
        currentProgress
      );

      // Garis hanya muncul ketika animasi sudah mulai.
      if (currentProgress > 0 && currentPoint) {
        ctx.save();

        ctx.beginPath();

        const first = project(points[0]);
        ctx.moveTo(first.x, first.y);

        for (let i = 1; i < visiblePoints.length; i++) {
          const p = project(visiblePoints[i]);
          ctx.lineTo(p.x, p.y);
        }

        const currentProjected = project(currentPoint);
        ctx.lineTo(currentProjected.x, currentProjected.y);

        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.lineWidth = 12;
        ctx.strokeStyle = accent;
        ctx.shadowColor = accent;
        ctx.shadowBlur = 20;
        ctx.stroke();

        ctx.restore();

        // Satu titik bergerak di ujung garis.
        ctx.save();

        ctx.beginPath();
        ctx.arc(
          currentProjected.x,
          currentProjected.y,
          13,
          0,
          Math.PI * 2
        );

        ctx.fillStyle = accent;
        ctx.shadowColor = accent;
        ctx.shadowBlur = 25;
        ctx.fill();

        ctx.restore();
      }

      // Judul dan statistik.
      // Tidak ada kotak/background agar overlay tetap transparan.
      ctx.save();

      ctx.textAlign = "center";
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0,0,0,0.7)";
      ctx.shadowBlur = 10;

      ctx.font = "bold 76px Arial";
      ctx.fillText(title.toUpperCase(), width / 2, 150);

      ctx.font = "32px Arial";
      ctx.fillText(subtitle.toUpperCase(), width / 2, 205);

      ctx.shadowBlur = 8;

      const statsY = height - 420;

      ctx.font = "bold 82px Arial";
      ctx.fillText(
        fmtKm(totalDistance),
        width / 2,
        statsY
      );

      ctx.font = "30px Arial";
      ctx.fillText("KILOMETERS", width / 2, statsY + 55);

      ctx.font = "bold 64px Arial";
      ctx.fillText(
        fmtTime(activity.duration),
        width / 2,
        statsY + 155
      );

      ctx.font = "30px Arial";
      ctx.fillText("DURATION", width / 2, statsY + 205);

      ctx.font = "bold 58px Arial";
      ctx.fillText(
        fmtPace(activity.pace),
        width / 2,
        statsY + 305
      );

      ctx.font = "30px Arial";
      ctx.fillText("AVG PACE / KM", width / 2, statsY + 355);

      ctx.restore();

      // Footer
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "26px Arial";
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0,0,0,0.7)";
      ctx.shadowBlur = 8;
      ctx.fillText("POWERED BY RUNFRAME", width / 2, height - 80);
      ctx.restore();
    },
    [activity, accent, title, subtitle]
  );

  useEffect(() => {
    paint(progress);
  }, [paint, progress]);

  useEffect(() => {
    if (!activity || !mapRef.current || mapInstanceRef.current) return;

    const map = L.map(mapRef.current, {
      zoomControl: true,
    });

    mapInstanceRef.current = map;

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
    }).addTo(map);

    const coordinates = activity.points.map((point) => [
      point.lat,
      point.lon,
    ]);

    const line = L.polyline(coordinates, {
      color: accent,
      weight: 4,
    }).addTo(map);

    map.fitBounds(line.getBounds(), {
      padding: [30, 30],
    });

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, [activity, accent]);

  useEffect(() => {
    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, []);

  function handleFile(event) {
    const file = event.target.files?.[0];

    if (!file) return;

    setError("");
    setExportMessage("");

    if (!file.name.toLowerCase().endsWith(".gpx")) {
      setError("Silakan pilih file dengan format GPX.");
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      try {
        const result = parseGPX(reader.result);

        setActivity(result);
        setFileName(file.name);
        setProgress(0);
        setIsPlaying(false);

        if (animationRef.current) {
          cancelAnimationFrame(animationRef.current);
        }
      } catch (err) {
        setError(err.message || "Gagal membaca file GPX.");
      }
    };

    reader.onerror = () => {
      setError("File tidak dapat dibaca.");
    };

    reader.readAsText(file);
  }

  function playAnimation() {
    if (!activity) {
      setError("Import file GPX terlebih dahulu.");
      return;
    }

    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
    }

    setProgress(0);
    setIsPlaying(true);
    startTimeRef.current = null;

    const animate = (timestamp) => {
      if (!startTimeRef.current) {
        startTimeRef.current = timestamp;
      }

      const elapsed = (timestamp - startTimeRef.current) / 1000;
      const nextProgress = Math.min(elapsed / duration, 1);

      setProgress(nextProgress);

      if (nextProgress < 1) {
        animationRef.current = requestAnimationFrame(animate);
      } else {
        setIsPlaying(false);
      }
    };

    animationRef.current = requestAnimationFrame(animate);
  }

  function pauseAnimation() {
    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
    }

    setIsPlaying(false);
  }

  function resetAnimation() {
    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
    }

    setProgress(0);
    setIsPlaying(false);
  }

  async function exportVideo() {
    const canvas = canvasRef.current;

    if (!canvas || !activity) {
      setError("Import GPX terlebih dahulu.");
      return;
    }

    if (!canvas.captureStream || !window.MediaRecorder) {
      setError(
        "Browser ini belum mendukung perekaman video canvas. Coba gunakan browser desktop."
      );
      return;
    }

    setError("");
    setExportMessage("");
    setIsExporting(true);

    try {
      const stream = canvas.captureStream(30);

      const mimeCandidates =
        exportFormat === "webm"
          ? [
              "video/webm;codecs=vp9",
              "video/webm;codecs=vp8",
              "video/webm",
            ]
          : [
              "video/mp4",
              "video/webm;codecs=vp9",
              "video/webm",
            ];

      const mimeType = mimeCandidates.find((type) =>
        MediaRecorder.isTypeSupported(type)
      );

      if (!mimeType) {
        throw new Error("Format video tidak didukung browser.");
      }

      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 8000000,
      });

      const chunks = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onerror = () => {
        setError("Terjadi kesalahan saat merekam video.");
        setIsExporting(false);
        stream.getTracks().forEach((track) => track.stop());
      };

      recorder.onstop = () => {
        const blob = new Blob(chunks, {
          type: mimeType,
        });

        const extension = mimeType.includes("mp4")
          ? "mp4"
          : "webm";

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = `runframe-${Date.now()}.${extension}`;
        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 10000);

        stream.getTracks().forEach((track) => track.stop());

        setIsExporting(false);
        setExportMessage(
          `Video berhasil dibuat dalam format ${extension.toUpperCase()}.`
        );
      };

      setProgress(0);

      // Beri browser waktu menggambar frame pertama.
      paint(0);

      recorder.start();

      const start = performance.now();

      const renderExport = (now) => {
        const elapsed = (now - start) / 1000;
        const nextProgress = Math.min(elapsed / duration, 1);

        paint(nextProgress);
        setProgress(nextProgress);

        if (nextProgress < 1) {
          requestAnimationFrame(renderExport);
        } else {
          setTimeout(() => recorder.stop(), 300);
        }
      };

      requestAnimationFrame(renderExport);
    } catch (err) {
      setError(err.message || "Gagal export video.");
      setIsExporting(false);
    }
  }

  return (
    <div className="app">
      <header className="app-header">
        <h1>RUNFRAME</h1>
        <p>Turn your run into a story.</p>
      </header>

      <main className="app-content">
        <section className="panel">
          <h2>1. Import GPX</h2>

          <input
            type="file"
            accept=".gpx,application/gpx+xml"
            onChange={handleFile}
          />

          {fileName && (
            <p className="file-name">
              File: {fileName}
            </p>
          )}

          {error && (
            <p className="error-message">
              {error}
            </p>
          )}

          {exportMessage && (
            <p className="success-message">
              {exportMessage}
            </p>
          )}
        </section>

        {activity && (
          <>
            <section className="panel">
              <h2>2. Activity</h2>

              <div className="stats-grid">
                <div>
                  <strong>{fmtKm(activity.distance)} km</strong>
                  <span>Distance</span>
                </div>

                <div>
                  <strong>{fmtTime(activity.duration)}</strong>
                  <span>Duration</span>
                </div>

                <div>
                  <strong>{fmtPace(activity.pace)}</strong>
                  <span>Avg pace</span>
                </div>

                <div>
                  <strong>
                    {Math.round(activity.elevationGain)} m
                  </strong>
                  <span>Elevation gain</span>
                </div>
              </div>
            </section>

            <section className="panel">
              <h2>3. Customize</h2>

              <label>
                Title
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>

              <label>
                Subtitle
                <input
                  value={subtitle}
                  onChange={(event) => setSubtitle(event.target.value)}
                />
              </label>

              <label>
                Line color
                <input
                  type="color"
                  value={accent}
                  onChange={(event) => setAccent(event.target.value)}
                />
              </label>

              <label>
                Animation duration (seconds)
                <input
                  type="number"
                  min="5"
                  max="180"
                  value={duration}
                  onChange={(event) =>
                    setDuration(
                      Math.max(5, Math.min(180, Number(event.target.value) || 30))
                    )
                  }
                />
              </label>

              <label>
                Export format
                <select
                  value={exportFormat}
                  onChange={(event) => setExportFormat(event.target.value)}
                >
                  <option value="webm">WebM</option>
                  <option value="mp4">MP4 (if supported)</option>
                </select>
              </label>
            </section>

            <section className="panel">
              <h2>4. Route map</h2>
              <div
                ref={mapRef}
                className="map-container"
              />
            </section>

            <section className="panel">
              <h2>5. Video preview</h2>

              <div className="video-frame">
                <canvas
                  ref={canvasRef}
                  width={width}
                  height={height}
                />
              </div>

              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${progress * 100}%`,
                  }}
                />
              </div>

              <p className="progress-label">
                {Math.round(progress * 100)}%
              </p>

              <div className="control-buttons">
                <button
                  onClick={playAnimation}
                  disabled={isPlaying || isExporting}
                >
                  Play
                </button>

                <button
                  onClick={pauseAnimation}
                  disabled={!isPlaying}
                >
                  Pause
                </button>

                <button
                  onClick={resetAnimation}
                  disabled={isExporting}
                >
                  Reset
                </button>
              </div>

              <button
                className="export-button"
                onClick={exportVideo}
                disabled={isExporting}
              >
                {isExporting ? "Exporting..." : "Export Video"}
              </button>
            </section>
          </>
        )}
      </main>

      <footer className="app-footer">
        RUNFRAME · RUN YOUR STORY
      </footer>
    </div>
  );
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Runframe />
  </React.StrictMode>
);
