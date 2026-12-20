import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  if (process.env.VERCEL === '1') {
    const apiBaseUrl = process.env.VITE_API_BASE_URL || env.VITE_API_BASE_URL
    const backendConnected = process.env.VITE_BACKEND_CONNECTED || env.VITE_BACKEND_CONNECTED
    const demoMode = process.env.VITE_DEMO_MODE || env.VITE_DEMO_MODE
    let apiUrl: URL | undefined
    try {
      if (apiBaseUrl) apiUrl = new URL(apiBaseUrl)
    } catch {
      apiUrl = undefined
    }

    if (
      !apiUrl ||
      apiUrl.protocol !== 'https:' ||
      apiUrl.hostname === 'localhost' ||
      apiUrl.hostname === '127.0.0.1' ||
      backendConnected !== 'true' ||
      demoMode !== 'false'
    ) {
      throw new Error(
        'Vercel builds require an HTTPS VITE_API_BASE_URL, VITE_BACKEND_CONNECTED=true, and VITE_DEMO_MODE=false.'
      )
    }
  }

  return { plugins: [react()] }
})
