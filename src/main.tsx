import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { AuthProvider } from './context/AuthContext'
import './index.css'

const PROJECT_TOKEN_KEY = 'qv_project_owner_token'
const OWNER_TOKEN_BRIDGE_KEY = 'qv_project_owner_bridge'

function restoreProjectOwnerToken() {
  const hashParams = new URLSearchParams(window.location.hash.slice(1))
  const bridgedToken = hashParams.get(OWNER_TOKEN_BRIDGE_KEY)
  if (bridgedToken) {
    localStorage.setItem(PROJECT_TOKEN_KEY, bridgedToken)
    const previousHash = hashParams.get('qv_previous_hash') ?? ''
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${previousHash}`
    )
  }

  const legacyToken = sessionStorage.getItem(PROJECT_TOKEN_KEY)
  if (legacyToken && !localStorage.getItem(PROJECT_TOKEN_KEY)) {
    localStorage.setItem(PROJECT_TOKEN_KEY, legacyToken)
  }
}

function redirectProjectOwnerTokenToCanonicalHost() {
  if (window.location.hostname !== '127.0.0.1' || window.location.port !== '5173') {
    return false
  }

  const token =
    localStorage.getItem(PROJECT_TOKEN_KEY) ??
    sessionStorage.getItem(PROJECT_TOKEN_KEY)
  const target = new URL(window.location.href)
  target.hostname = 'localhost'
  if (token) {
    target.hash = new URLSearchParams({
      [OWNER_TOKEN_BRIDGE_KEY]: token,
      qv_previous_hash: window.location.hash,
    }).toString()
  }
  window.location.replace(target.href)
  return true
}

if (!redirectProjectOwnerTokenToCanonicalHost()) {
  restoreProjectOwnerToken()
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <AuthProvider>
        <App />
      </AuthProvider>
    </React.StrictMode>
  )
}
