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
`src/config/app.ts` sets `DEMO_MODE = true` and `IS_BACKEND_CONNECTED = false`. Sample data shows a DemoBadge. Sign-in is a labelled demo; passwords are never stored.

## What works now
Routing (public + /app/* + 404), light/dark theme saved in localStorage, responsive public nav, footer, website help assistant, collapsible/mobile dashboard sidebar, Overview with demo chart, and My Datasets: real CSV/XLS/XLSX parsing in the browser with column types, missing values, duplicates and a preview table.

## Stubs (later phases)
Dashboard Workspace (react-grid-layout is installed), Documents + Knowledge Assistant, Visualizations, Insights, Reports, Settings, dataset transforms/undo/export.

## Architecture
    src/config        app flags
    src/context       ThemeProvider
    src/layouts       Public and Dashboard layouts
    src/pages         public/ and dashboard/ pages
    src/services      storage/ (localStorage), data-processing/ (PapaParse, SheetJS), api/ (future FastAPI)

## Future FastAPI integration
Add clients in `src/services/api/` against `API_BASE_URL`: AI Data Analyst (Pandas + DuckDB execute, Gemini only plans), Knowledge Assistant (RAG with cited file + page), insights and reports. Swap `storage` calls for API calls when the backend exists.
