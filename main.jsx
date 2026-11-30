
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';

const fmtTime = (seconds) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';

  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
};

const fmtPace = (seconds) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';

  const minutes = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);

  return `${minutes}:${String(secs).padStart(2, '0')}`;
};

const fmtKm = (meters) => {
  if (!Number.isFinite(meters)) return '0.00';
  return (meters / 1000).toFixed(2);
};

function parseGPX(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');

  if (doc.querySelector('parsererror')) {
    throw new Error('File GPX tidak valid atau rusak.');
  }

  const nodes = Array.from(doc.querySelectorAll('trkpt, rtept'));

  if (nodes.length < 2) {
    throw new Error('GPX harus memiliki minimal 2 titik GPS.');
  }

  let points = nodes.map((node) => {
    const elevation = node.querySelector('ele')?.textContent;
    const time = node.querySelector('time')?.textContent;

    return {
      lat: Number(node.getAttribute('lat')),
      lon: Number(node.getAttribute('lon')),
      ele: Number(elevation) || 0,
      time: time || null
    };
  }).filter((point) =>
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lon) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lon) <= 180
  );

  if (points.length < 2) {
    throw new Error('Tidak ditemukan cukup titik GPS yang valid.');
  }

  const haversine = (a, b) => {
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

  let distance = 0;

  points = points.map((point, index) => {
    if (index > 0) {
      distance += haversine(points[index - 1], point);
    }

    return {
      ...point,
      distance: distance
    };
  });

  const timedPoints = points.filter((point) => {
    return point.time && Number.isFinite(Date.parse(point.time));
  });

  let duration = 0;
  let hasTime = false;

  if (timedPoints.length >= 2) {
    const firstTime = Date.parse(timedPoints[0].time);
    const lastTime = Date.parse(timedPoints[timedPoints.length - 1].time);

    duration = Math.max(0, (lastTime - firstTime) / 1000);
    hasTime = duration > 0;
  }

  let elevationGain = 0;

  for (let i = 1; i < points.length; i++) {
    const difference = points[i].ele - points[i - 1].ele;

    if (difference > 0) {
      elevationGain += difference;
    }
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
    hasTime,
    name: doc.querySelector('name')?.textContent?.trim() || 'GPX Activity'
  };
}

function App() {
  const [fileName, setFileName] = useState('');
  const [activity, setActivity] = useState(null);
  const [error, setError] = useState('');

  const [duration, setDuration] = useState(30);
  const [style, setStyle] = useState('night');
  const [accent, setAccent] = useState('#b9ff36');

  const [title, setTitle] = useState('MORNING RUN');
  const [subtitle, setSubtitle] = useState('YOUR RUN. YOUR FILM.');

  const [isExport, setIsExport] = useState(false);
  const [progress, setProgress] = useState(0);
  const [exportFormat, setExportFormat] = useState('auto');

  const mapRef = useRef(null);
  const mapObj = useRef(null);
  const routeRef = useRef(null);
  const markerRef = useRef(null);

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
      attributionControl: false
    }).setView([-6.2, 106.8], 13);

    L.tileLayer(
      'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      {
        maxZoom: 19,
        subdomains: 'abcd',
        attribution: '© OpenStreetMap © CARTO'
      }
    ).addTo(map);

    mapObj.current = map;

    requestAnimationFrame(() => {
      map.invalidateSize();
    });

    return () => {
      map.remove();
      mapObj.current = null;
    };
  }, []);

  // Update route on map
  useEffect(() => {
    const map = mapObj.current;

    if (!map) return;

    if (routeRef.current) {
      map.removeLayer(routeRef.current);
      routeRef.current = null;
    }

    if (markerRef.current) {
      map.removeLayer(markerRef.current);
      markerRef.current = null;
    }

    if (!activity || activity.points.length < 2) return;

    const latlngs = activity.points.map((point) => [
      point.lat,
      point.lon
    ]);

    routeRef.current = L.polyline(latlngs, {
      color: accent,
      weight: 5,
      opacity: 0.95,
      lineCap: 'round',
      lineJoin: 'round'
    }).addTo(map);

    markerRef.current = L.circleMarker(latlngs[0], {
      radius: 6,
      color: '#ffffff',
      fillColor: '#ffffff',
      fillOpacity: 1,
      weight: 2
    }).addTo(map);

    map.fitBounds(routeRef.current.getBounds(), {
      padding: [35, 35]
    });

    requestAnimationFrame(() => {
      map.invalidateSize();
    });
  }, [activity, accent]);

  // Update canvas preview
  useEffect(() => {
    drawPreview();
  }, [activity, duration, style, accent, title, subtitle]);

  function drawPreview() {
    const canvas = previewRef.current;

    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    paint(
      ctx,
      canvas.width,
      canvas.height,
      activityRef.current,
      1,
      style,
      accent,
      title,
      subtitle
    );
  }

  async function loadGPX(file) {
    if (!file) return;

    setError('');

    try {
      if (!file.name.toLowerCase().endsWith('.gpx')) {
        throw new Error('Pilih file dengan format .GPX.');
      }

      const text = await file.text();
      const data = parseGPX(text);

      setActivity(data);
      setFileName(file.name);
      setTitle(data.name.toUpperCase().slice(0, 28));

    } catch (err) {
      console.error('GPX import error:', err);

      setActivity(null);
      setFileName('');
      setError(err.message || 'Gagal membaca file GPX.');
    }
  }

  async function exportVideo() {
    if (!activity || isExport) return;

    const canvas = renderRef.current;

    if (!canvas) {
      setError('Canvas video tidak ditemukan.');
      return;
    }

    if (
      !canvas.captureStream ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError(
        'Browser ini belum mendukung ekspor video. Coba gunakan Chrome desktop atau browser yang mendukung MediaRecorder.'
      );
      return;
    }

    let stream;

    try {
      const ctx = canvas.getContext('2d');

      if (!ctx) {
        throw new Error('Tidak dapat membuat canvas video.');
      }

      const fps = 30;
      const totalFrames = duration * fps;

      stream = canvas.captureStream(fps);

      let mime = '';

      if (
        exportFormat === 'mp4' &&
        MediaRecorder.isTypeSupported('video/mp4')
      ) {
        mime = 'video/mp4';
      } else if (
        exportFormat === 'auto' &&
        MediaRecorder.isTypeSupported('video/mp4')
      ) {
        mime = 'video/mp4';
      } else if (
        MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ) {
        mime = 'video/webm;codecs=vp9';
      } else {
        mime = 'video/webm';
      }

      if (!MediaRecorder.isTypeSupported(mime)) {
        mime = '';
      }

      const recorder = mime
        ? new MediaRecorder(stream, {
            mimeType: mime,
            videoBitsPerSecond: 8000000
          })
        : new MediaRecorder(stream);

      const chunks = [];

      setIsExport(true);
      setProgress(0);
      setError('');

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onerror = (event) => {
        console.error('Recorder error:', event);
        setError('Terjadi kesalahan saat merekam video.');
        setIsExport(false);
        stream.getTracks().forEach((track) => track.stop());
      };

      recorder.onstop = () => {
        const blob = new Blob(chunks, {
          type: recorder.mimeType || 'video/webm'
        });

        const extension = blob.type.includes('mp4')
          ? 'mp4'
          : 'webm';

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');

        const safeName = fileName
          .replace(/\.gpx$/i, '')
          .replace(/[^a-z0-9-_]/gi, '-');

        link.href = url;
        link.download = `RUNFRAME-${safeName || 'RUN'}-${duration}s.${extension}`;

        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 3000);

        stream.getTracks().forEach((track) => track.stop());

        setIsExport(false);
        setProgress(100);
      };

      recorder.start(250);

      for (let i = 0; i <= totalFrames; i++) {
        paint(
          ctx,
          canvas.width,
          canvas.height,
          activity,
          i / totalFrames,
          style,
          accent,
          title,
          subtitle
        );

        setProgress(Math.round((i / totalFrames) * 100));

        await new Promise((resolve) => {
          setTimeout(resolve, 1000 / fps);
        });
      }

      if (recorder.state !== 'inactive') {
        recorder.stop();
      }

    } catch (err) {
      console.error('Export error:', err);

      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }

      setIsExport(false);
      setError(err.message || 'Gagal mengekspor video.');
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#">
          <span className="brandmark">R</span>
          <span>RUN<span className="lime">FRAME</span></span>
        </a>

        <div className="top-right">
          <span className="badge">
            <i /> GPX VIDEO STUDIO
          </span>

          <button
            className="ghost"
            onClick={() => document.getElementById('file')?.click()}
          >
            ＋ Import GPX
          </button>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="eyebrow">
            RUNFRAME STUDIO <span>•</span> VERSION 1.1
          </div>

          <h1>
            Your run.<br />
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
              <b>{fileName || 'Drop GPX file here'}</b>
              <span>or browse files · GPX format</span>

              <input
                id="file"
                type="file"
                accept=".gpx,application/gpx+xml,application/xml,text/xml"
                onChange={(event) => {
                  loadGPX(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>

            {error && (
              <div className="error">
                {error}
              </div>
            )}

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
                    setFileName('');
                    setError('');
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
                {[10, 15, 30, 45, 60].map((number) => (
                  <button
                    key={number}
                    className={duration === number ? 'selected' : ''}
                    onClick={() => setDuration(number)}
                  >
                    {number}s
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label>Visual style</label>

              <div className="style-cards">
                <button
                  className={style === 'night' ? 'active' : ''}
                  onClick={() => setStyle('night')}
                >
                  <span className="swatch night" />
                  <b>Night mode</b>
                  <small>Dark cinematic</small>
                </button>

                <button
                  className={style === 'light' ? 'active' : ''}
                  onClick={() => setStyle('light')}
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
                {[
                  '#b9ff36',
                  '#55d9ff',
                  '#ff735c',
                  '#c69cff',
                  '#ffffff'
                ].map((color) => (
                  <button
                    key={color}
                    className={accent === color ? 'chosen' : ''}
                    style={{ background: color }}
                    onClick={() => setAccent(color)}
                  />
                ))}
              </div>
            </div>

            <div className="field">
              <label>Video title</label>

              <input
                value={title}
                onChange={(event) => setTitle(event.target.value.slice(0, 30))}
                maxLength={30}
              />
            </div>

            <div className="field">
              <label>Tagline</label>

              <input
                value={subtitle}
                onChange={(event) =>
                  setSubtitle(event.target.value.slice(0, 40))
                }
                maxLength={40}
              />
            </div>

            <div className="field">
              <label>Export format</label>

              <select
                value={exportFormat}
                onChange={(event) => setExportFormat(event.target.value)}
              >
                <option value="auto">Automatic</option>
                <option value="mp4">MP4 if supported</option>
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
              🔒 Your GPX stays in this browser. Video renders locally.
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
                [
                  'DISTANCE',
                  activity ? `${fmtKm(activity.distance)} km` : '—'
                ],
                [
                  'DURATION',
                  activity ? fmtTime(activity.duration) : '—'
                ],
                [
                  'AVG PACE',
                  activity && activity.pace > 0
                    ? `${fmtPace(activity.pace)}/km`
                    : '—'
                ],
                [
                  'ELEVATION',
                  activity ? `${Math.round(activity.elevationGain)} m` : '—'
                ]
              ].map(([label, value]) => (
                <div className="stat" key={label}>
                  <small>{label}</small>
                  <b>{value}</b>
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
                  : 'Import GPX to view your route'}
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

function paint(ctx, width, height, activity, progress, theme, accent, title, subtitle) {
  const light = theme === 'light';

  const bg = light ? '#f5f5f0' : '#080c0a';
  const fg = light ? '#151914' : '#f4f7f1';
  const muted = light ? '#747a72' : '#89928a';

  ctx.clearRect(0, 0, width, height);

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const gradient = ctx.createRadialGradient(
    width * 0.5,
    height * 0.47,
    0,
    width * 0.5,
    height * 0.47,
    width * 0.75
  );

  gradient.addColorStop(0, light ? '#dfe5dc' : '#17251a');
  gradient.addColorStop(1, bg);

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  // Background grid
  ctx.strokeStyle = light
    ? 'rgba(25,40,25,.07)'
    : 'rgba(210,255,220,.045)';

  ctx.lineWidth = 1;

  for (let x = 0; x < width; x += width / 12) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }

  for (let y = 0; y < height; y += height / 18) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Header
  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.font = `700 ${width * 0.033}px Arial`;

  ctx.fillText(
    'RUNFRAME  /  GPS RUN FILM',
    width * 0.075,
    height * 0.08
  );

  ctx.fillStyle = fg;
  ctx.font = `800 ${width * 0.085}px Arial`;

  ctx.fillText(
    (title || 'YOUR RUN').toUpperCase(),
    width * 0.075,
    height * 0.14
  );

  ctx.fillStyle = muted;
  ctx.font = `500 ${width * 0.035}px Arial`;

  ctx.fillText(
    (subtitle || 'YOUR RUN. YOUR FILM.').toUpperCase(),
    width * 0.075,
    height * 0.17
  );

  // Route drawing
  if (activity && activity.points.length > 1) {
    const points = activity.points;

    // Find GPS boundaries without spreading large arrays
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    for (const point of points) {
      minLon = Math.min(minLon, point.lon);
      maxLon = Math.max(maxLon, point.lon);
      minLat = Math.min(minLat, point.lat);
      maxLat = Math.max(maxLat, point.lat);
    }

    const padding = width * 0.17;
    const top = height * 0.23;
    const bottom = height * 0.68;

    const usableWidth = width - padding * 2;
    const usableHeight = bottom - top;

    const centerLat = (minLat + maxLat) / 2;
    const centerLon = (minLon + maxLon) / 2;

    const cosine = Math.cos(centerLat * Math.PI / 180);

    const dx = Math.max((maxLon - minLon) * cosine, 0.0000001);
    const dy = Math.max(maxLat - minLat, 0.0000001);

    const scale = Math.min(
      usableWidth / dx,
      usableHeight / dy
    );

    const xy = (point) => [
      width / 2 + (point.lon - centerLon) * cosine * scale,
      height * 0.455 - (point.lat - centerLat) * scale
    ];

    const lastIndex = points.length - 1;

    const currentIndex = Math.max(
      1,
      Math.min(lastIndex, Math.floor(lastIndex * progress))
    );

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Full route background
    ctx.strokeStyle = light
      ? 'rgba(45,65,48,.18)'
      : 'rgba(220,255,225,.13)';

    ctx.lineWidth = width * 0.028;
    ctx.beginPath();

    points.forEach((point, index) => {
      const [x, y] = xy(point);

      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });

    ctx.stroke();

    // Animated route
    ctx.strokeStyle = accent;
    ctx.lineWidth = width * 0.013;
    ctx.shadowColor = accent;
    ctx.shadowBlur = width * 0.025;

    ctx.beginPath();

    for (let i = 0; i <= currentIndex; i++) {
      const [x, y] = xy(points[i]);

      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }

    ctx.stroke();
    ctx.shadowBlur = 0;

    const [startX, startY] = xy(points[0]);
    const [endX, endY] = xy(points[currentIndex]);

    const markers = [
      [startX, startY, '#ffffff', 'START'],
      [
        endX,
        endY,
        accent,
        progress >= 1 ? 'FINISH' : ''
      ]
    ];

    markers.forEach(([x, y, color, label]) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, width * 0.018, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = bg;
      ctx.lineWidth = width * 0.006;
      ctx.stroke();

      if (label) {
        ctx.fillStyle = fg;
        ctx.font = `700 ${width * 0.025}px Arial`;
        ctx.fillText(label, x + width * 0.025, y - width * 0.025);
      }
    });
  }

  // Statistics card
  const distance = activity
    ? activity.distance / 1000 * progress
    : 0;

  const elapsed = activity
    ? activity.duration * progress
    : 0;

  const pace = activity?.pace ?? 0;
  const cardY = height * 0.745;

  ctx.fillStyle = light
    ? 'rgba(255,255,255,.72)'
    : 'rgba(255,255,255,.055)';

  roundedRect(
    ctx,
    width * 0.07,
    cardY,
    width * 0.86,
    height * 0.16,
    width * 0.025
  );

  ctx.fillStyle = muted;
  ctx.font = `600 ${width * 0.027}px Arial`;

  ctx.fillText('DISTANCE', width * 0.105, cardY + height * 0.045);
  ctx.fillText('TIME', width * 0.55, cardY + height * 0.045);

  ctx.fillStyle = fg;
  ctx.font = `800 ${width * 0.095}px Arial`;

  ctx.fillText(distance.toFixed(2), width * 0.105, cardY + height * 0.095);

  ctx.font = `800 ${width * 0.075}px Arial`;

  ctx.fillText(
    fmtTime(elapsed),
    width * 0.55,
    cardY + height * 0.095
  );

  ctx.fillStyle = muted;
  ctx.font = `600 ${width * 0.027}px Arial`;

  ctx.fillText('KM', width * 0.105, cardY + height * 0.12);
  ctx.fillText('AVG PACE', width * 0.105, cardY + height * 0.145);

  ctx.fillStyle = fg;
  ctx.font = `700 ${width * 0.04}px Arial`;

  ctx.fillText(
    activity && pace > 0 ? `${fmtPace(pace)} /KM` : '—',
    width * 0.3,
    cardY + height * 0.145
  );

  // Footer
  ctx.fillStyle = accent;
  ctx.fillRect(
    width * 0.075,
    height * 0.94,
    width * 0.85,
    height * 0.004
  );

  ctx.fillStyle = muted;
  ctx.font = `600 ${width * 0.026}px Arial`;

  ctx.textAlign = 'left';
  ctx.fillText(
    'YOUR RUN. YOUR ROUTE. YOUR STORY.',
    width * 0.075,
    height * 0.97
  );

  ctx.textAlign = 'right';
  ctx.fillText('RUNFRAME', width * 0.925, height * 0.97);

  ctx.textAlign = 'left';
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(
    x + width,
    y + height,
    x + width - r,
    y + height
  );
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
}

const rootElement = document.getElementById('root');

if (rootElement) {
  createRoot(rootElement).render(<App />);
}
