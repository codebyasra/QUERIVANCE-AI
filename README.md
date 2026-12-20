# Queryvance AI — frontend skeleton
Beyond Data. Toward Intelligence.

## Prerequisites
Node.js 18+ and npm.

## Run
    npm install
    npm run dev        # http://localhost:5173
    npm run build      # production build in dist/
    npm run preview

## Demo mode
The frontend reads `VITE_DEMO_MODE` and `VITE_BACKEND_CONNECTED` at build time. Defaults preserve the demo experience; production builds should set both values to `false` and `true`, respectively. Sign-in is a labelled demo; passwords are never stored.

## What works now
Routing (public + /app/* + 404), light/dark theme saved in localStorage, responsive public nav, footer, website help assistant, collapsible/mobile dashboard sidebar, Overview with demo chart, and My Datasets: real CSV/XLS/XLSX parsing in the browser with column types, missing values, duplicates and a preview table.

## Stubs (later phases)
Dashboard Workspace (react-grid-layout is installed), Documents + Knowledge Assistant, Visualizations, Insights, Reports, Settings, dataset transforms/undo/export.

## Architecture
    src/config        app flags
    src/context       ThemeProvider
    src/layouts       Public and Dashboard layouts
    src/pages         public/ and dashboard/ pages
    src/services      storage/ (localStorage), data-processing/ (PapaParse, SheetJS), api/ (FastAPI clients)
    backend/app       FastAPI, DuckDB, SQLite persistence and file storage

## Backend integration

The React app connects to the FastAPI backend through `API_BASE_URL`. Uploads are parsed by Pandas, SQL executes through DuckDB, and datasets/workspace state/project resources are stored server-side with owner-token isolation.

## Production storage and deployment

- The backend keeps project, SQL workspace, dataset and workspace-metadata SQLite databases, plus uploaded source files, under `QUERYVANCE_DATA_DIR` (uploads default to its `uploads/` subdirectory). Locally this defaults to `backend/`, preserving the existing SQLite files.
- On Render, the included `render.yaml` configures a 0.5 CPU/512 MB web service, mounts a persistent disk at `/var/data`, and sets `QUERYVANCE_DATA_DIR=/var/data`. Startup fails unless that path is the mounted disk, uploads remain under it, and `FRONTEND_ORIGINS` contains at least one HTTPS frontend origin. SQLite plus a Render disk is intended for a single backend instance; use a managed database/object store before horizontal scaling.
- On first startup with a new data directory, existing project/session SQLite files in `backend/` are copied with SQLite's backup API only when the corresponding destination file does not exist. Existing destination data is never overwritten.
- Gitignored local databases are intentionally not committed. Before deploying existing Project Workspace data, copy `backend/.project_workspace.sqlite3` (and any local `.workspace_sessions.sqlite3` you need) to the Render disk at `/var/data/` before first startup; the automatic copy can only migrate files present on the Render instance. Existing browser-cached dataset rows sync on the next visit with their owner token, but original bytes from uploads made before this storage feature cannot be reconstructed and those source files must be uploaded again.
- Uploaded CSV/XLS/XLSX originals are stored as generated filenames on the persistent disk; parsed rows and metadata are owner-token scoped in SQLite. The download API requires the same `X-Data-Owner-Token` as the list/upload APIs.
- `vercel.json` pins the Vite build command and `dist` output directory. Vercel builds fail unless `VITE_API_BASE_URL` is an HTTPS URL and `VITE_BACKEND_CONNECTED=true` and `VITE_DEMO_MODE=false`, preventing a production deploy that silently targets localhost or demo mode. Set backend `FRONTEND_ORIGINS` to the exact HTTPS Vercel site origin(s). `ANTHROPIC_API_KEY` remains a backend-only secret.
- `.env.*` files and SQLite/database files are ignored by Git, except safe `.env.example` templates. The local workspace-session database was removed from Git tracking without deleting its local file; its earlier committed contents remain in existing Git history.
- Owner tokens are bearer credentials stored in browser storage, matching the existing project/workspace access model; they are hashed in the backend database. This is data isolation, not a substitute for an account login or token rotation system.

The local persistence tests verify upload, retrieval, isolation, project linking, migration, and recovery after an actual Uvicorn process restart. Render/Vercel behavior must still be verified after live deployment and persistent-disk attachment.

### First deployment checklist

1. Import `render.yaml` as a Render Blueprint. Before the service starts, set `FRONTEND_ORIGINS` to the intended HTTPS Vercel production origin; keep `ANTHROPIC_API_KEY` in Render only if Claude SQL generation is needed.
2. If migrating existing local projects or SQL sessions, transfer the required SQLite databases to the Render disk at `/var/data/` before first startup. Do not commit local databases to accomplish this.
3. Deploy the backend and verify `https://<render-service>.onrender.com/api/health`.
4. Import the repository root into Vercel. Set `VITE_API_BASE_URL` to the Render service origin, `VITE_BACKEND_CONNECTED=true`, and `VITE_DEMO_MODE=false` for the deployment environments you use.
5. Deploy the frontend. If its actual production origin differs from the value in step 1, update Render `FRONTEND_ORIGINS` and redeploy the backend.
6. Upload a test dataset, restart/redeploy the Render service, and verify dataset retrieval before treating production persistence as confirmed.
