import { API_BASE_URL, IS_BACKEND_CONNECTED } from '../../config/app'
import { QueryResult, Row } from '../../types/workspace'
import { authenticatedApiFetch } from '../api'

export interface HealthStatus {
  connected: boolean
  status: 'online' | 'offline' | 'demo'
  latencyMs?: number
  message: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!IS_BACKEND_CONNECTED) {
    throw new Error('Backend is not connected (IS_BACKEND_CONNECTED = false).')
  }
  const headers = new Headers(init?.headers)
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const res = await authenticatedApiFetch(path, {
    ...init,
    headers,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new Error(`API ${res.status}: ${text}`)
  }
  return (await res.json()) as T
}

export const apiClient = {
  async checkHealth(customUrl?: string): Promise<HealthStatus> {
    const url = (customUrl ?? API_BASE_URL).replace(/\/$/, '')
    const started = performance.now()
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 3000)
      const res = await authenticatedApiFetch(`${url}/api/health`, { signal: controller.signal })
      clearTimeout(timer)
      const latencyMs = Math.round(performance.now() - started)
      if (!res.ok) {
        return {
          connected: false,
          status: 'offline',
          latencyMs,
          message: `Server responded with HTTP ${res.status}.`,
        }
      }
      return {
        connected: true,
        status: 'online',
        latencyMs,
        message: `Connected to FastAPI backend at ${url} (${latencyMs} ms).`,
      }
    } catch {
      return {
        connected: false,
        status: IS_BACKEND_CONNECTED ? 'offline' : 'demo',
        message: `No FastAPI server reachable at ${url}. Running with local browser analytics.`,
      }
    }
  },

  queryDataset(datasetId: string, question: string, rows: Row[]) {
    return request<QueryResult>('/api/v1/analyst/query', {
      method: 'POST',
      body: JSON.stringify({ dataset_id: datasetId, question, sample_rows: rows.slice(0, 5) }),
    })
  },

  queryDocuments(question: string, documentIds: string[]) {
    return request<{ answer: string; citations: { document: string; page: number; excerpt: string }[] }>(
      '/api/v1/rag/query',
      {
        method: 'POST',
        body: JSON.stringify({ question, document_ids: documentIds }),
      }
    )
  },
}
