import { API_BASE_URL } from '../config/app'

export interface WorkspaceDataset {
  id: string
  name: string
  columns: string[]
  rows: Record<string, unknown>[]
  uploadedAt?: string
  isSample?: boolean
}

export interface WorkspaceSession {
  session_id: string
  owner_token?: string
  created_at?: string
  updated_at?: string
  original: WorkspaceDataset[]
  working: WorkspaceDataset[]
  sandbox: WorkspaceDataset[]
}

export interface SandboxQueryResponse {
  status: string
  confirmation_required?: boolean
  affected_rows?: number
  sql?: string
  columns?: string[]
  rows?: Record<string, unknown>[]
  row_count?: number
  mutated?: boolean
  updated_dataset?: { columns: string[]; rows: Record<string, unknown>[] } | null
  sandbox?: WorkspaceDataset[]
  derived_tables?: unknown[]
  dropped_tables?: string[]
  original_unchanged?: boolean
}

export interface SQLStatementClassification {
  text: string
  kind: string
  read_only: boolean
  mutating: boolean
  destructive: boolean
  requires_confirmation: boolean
}

export async function classifySQL(sql: string): Promise<{ status: string; statements: SQLStatementClassification[] }> {
  const response = await fetch(`${API_BASE_URL}/api/sql/classify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql }),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'SQL classification failed')
  }
  return response.json()
}

export interface NaturalLanguageSQLResponse {
  status: string
  sql: string
  statements: SQLStatementClassification[]
}

export async function generateNaturalLanguageSQL(
  instruction: string,
  tables?: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>,
  sessionId?: string,
  ownerToken?: string
): Promise<NaturalLanguageSQLResponse> {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (ownerToken) headers.set('X-Workspace-Owner-Token', ownerToken)
  const response = await fetch(`${API_BASE_URL}/api/sql/natural-language`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ instruction, session_id: sessionId, tables }),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'Claude SQL generation failed')
  }
  return response.json()
}

export interface AnalystPayload {
  dataset_name: string
  columns: string[]
  rows: Record<string, unknown>[]
  tables?: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>
  instruction: string
  sql_override?: string
  confirmed?: boolean
  mismatch_strategy?: string
}

export interface AnalystResponse {
  status: 'success' | 'confirmation_required' | 'needs_clarification' | 'error'
  operation: string
  sql: string
  explanation: string
  execution_time_ms?: number
  affected_rows?: number | null
  columns?: string[]
  rows?: Record<string, unknown>[]
  row_count?: number
  mutated?: boolean
  destructive?: boolean
  added_columns?: string[]
  removed_columns?: string[]
  updated_dataset?: {
    columns: string[]
    rows: Record<string, unknown>[]
  } | null
  derived_tables?: {
    name: string
    columns: string[]
    rows: Record<string, unknown>[]
    row_count: number
  }[]
  dropped_tables?: string[]
  created_views?: string[]
  created_indexes?: string[]
  active_dropped?: boolean
  available_columns?: string[]
  error?: string | null
  error_type?: string | null
  clarification_options?: { id: string; label: string }[]
}

export async function checkBackend() {
  const response = await fetch(`${API_BASE_URL}/api/health`)
  if (!response.ok) {
    throw new Error('Backend connection failed')
  }
  return response.json()
}

export async function uploadDataset(file: File) {
  const formData = new FormData()
  formData.append('file', file)

  const response = await fetch(`${API_BASE_URL}/api/datasets/upload`, {
    method: 'POST',
    body: formData,
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'Dataset upload failed')
  }

  return response.json()
}

export async function executeDatasetQuery(
  rows: Record<string, unknown>[],
  sql: string,
  question?: string
) {
  const response = await fetch(`${API_BASE_URL}/api/datasets/query`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(question ? { rows, sql, question } : { rows, sql }),
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'SQL query failed')
  }

  return response.json() as Promise<{
    columns: string[]
    rows: Record<string, unknown>[]
    row_count: number
    status: string
    sql?: string
    intent?: 'lookup' | 'count'
    filter_column?: string
    filter_value?: string
  }>
}

export async function runAnalystOperation(payload: AnalystPayload): Promise<AnalystResponse> {
  const response = await fetch(`${API_BASE_URL}/api/datasets/analyst`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'Analyst operation failed')
  }

  return response.json() as Promise<AnalystResponse>
}

async function workspaceRequest<T>(
  path: string,
  ownerToken?: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Content-Type', 'application/json')
  if (ownerToken) headers.set('X-Workspace-Owner-Token', ownerToken)
  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'Workspace operation failed')
  }
  return response.json() as Promise<T>
}

export function createWorkspace(datasets: WorkspaceDataset[]) {
  return workspaceRequest<WorkspaceSession>('/api/workspaces', undefined, {
    method: 'POST',
    body: JSON.stringify({ datasets }),
  })
}

export function getWorkspace(sessionId: string, ownerToken: string) {
  return workspaceRequest<WorkspaceSession>(`/api/workspaces/${encodeURIComponent(sessionId)}`, ownerToken)
}

export function queryWorkspaceSandbox(
  sessionId: string,
  ownerToken: string,
  sql: string,
  datasetId?: string,
  confirmed = false
) {
  return workspaceRequest<SandboxQueryResponse>(
    `/api/workspaces/${encodeURIComponent(sessionId)}/sandbox/query`,
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({ sql, dataset_id: datasetId, confirmed }),
    }
  )
}

export function discardWorkspaceSandbox(sessionId: string, ownerToken: string) {
  return workspaceRequest<WorkspaceSession>(
    `/api/workspaces/${encodeURIComponent(sessionId)}/sandbox/discard`,
    ownerToken,
    { method: 'POST', body: '{}' }
  )
}

export function applyWorkspaceSandbox(sessionId: string, ownerToken: string) {
  return workspaceRequest<WorkspaceSession>(
    `/api/workspaces/${encodeURIComponent(sessionId)}/apply`,
    ownerToken,
    { method: 'POST', body: '{}' }
  )
}

export function undoWorkspaceApply(sessionId: string, ownerToken: string) {
  return workspaceRequest<WorkspaceSession>(
    `/api/workspaces/${encodeURIComponent(sessionId)}/undo`,
    ownerToken,
    { method: 'POST', body: '{}' }
  )
}

export function syncWorkspaceDatasets(
  sessionId: string,
  ownerToken: string,
  datasets: WorkspaceDataset[]
) {
  return workspaceRequest<WorkspaceSession>(
    `/api/workspaces/${encodeURIComponent(sessionId)}/datasets/sync`,
    ownerToken,
    { method: 'POST', body: JSON.stringify({ datasets }) }
  )
}
