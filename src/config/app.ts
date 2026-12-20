export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE !== 'false'
export const IS_BACKEND_CONNECTED = import.meta.env.VITE_BACKEND_CONNECTED === 'true'
export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
).replace(/\/$/, '')
