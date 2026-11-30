# RUNFRAME 1.0

A browser-local GPX-to-running-video studio. Upload GPX, preview the activity map and statistics, customize the video title/style/accent/duration, then render a portrait video from a canvas.

## Requirements
- Node.js 18+ (20 LTS recommended)

## Run locally
```bash
npm install
npm run dev
```
Open the Vite URL (usually http://localhost:5173).

## Production build / Vercel
```bash
npm run build
npm run preview
```
Deploy the repository to Vercel with Framework Preset **Vite**, Build Command `npm run build`, Output Directory `dist`, Root Directory `./`.

## Notes
- GPX is parsed locally in the browser; it is not uploaded to an application backend.
- Route preview map uses Carto dark tiles and Leaflet; internet is needed to load tiles.
- Export is a locally rendered canvas recording. The app selects MP4 only if the browser reports native MP4 MediaRecorder support; otherwise it exports WebM. Browser codecs vary by device.
- The export map design is a stylized route canvas rather than a tile-based satellite map, avoiding cross-origin tile capture restrictions.
