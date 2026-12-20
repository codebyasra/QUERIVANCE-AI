import { API_BASE_URL } from '../config/app'

export interface WorkspaceDataset {
  id: string
  name: string
  columns: string[]
  column_types?: Record<string, string>
  rows: Record<string, unknown>[]
  uploadedAt?: string
  isSample?: boolean
  sheetNames?: string[]
  activeSheet?: string
  originalFileAvailable?: boolean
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

export interface ProjectResourceMap {
  dataset_ids: string[]
  datasets: Record<string, unknown>[]
  saved_queries: Record<string, unknown>[]
  visualizations: Record<string, unknown>[]
  dashboards: Record<string, unknown>[]
  workflows: Record<string, unknown>[]
  reports: Record<string, unknown>[]
}

export interface ProjectRecord {
  id: string
  name: string
  description: string
  status: string
  archived: boolean
  created_at: string
  updated_at: string
  resources: ProjectResourceMap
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
  updated_dataset?: {
    columns: string[]
    column_types?: Record<string, string>
    rows: Record<string, unknown>[]
  } | null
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

export interface AnalystPayload {
  dataset_name: string
  columns: string[]
  rows: Record<string, unknown>[]
  tables?: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>
  instruction: string
  confirmed?: boolean
  mismatch_strategy?: string
}

export interface SQLConversionPayload {
  instruction: string
  columns: string[]
  rows: Record<string, unknown>[]
  tables: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>
}

export interface SQLConversionResponse {
  status: 'success' | 'needs_clarification' | 'error'
  operation: string
  sql: string
  explanation: string
  error?: string | null
  mutating?: boolean
  destructive?: boolean
  available_columns?: string[]
  clarification_options?: { id: string; label: string }[]
}

export async function convertNaturalLanguageToSQL(
  payload: SQLConversionPayload
): Promise<SQLConversionResponse> {
  const response = await fetch(`${API_BASE_URL}/api/sql/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'Could not convert the instruction to SQL')
  }

  return response.json() as Promise<SQLConversionResponse>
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
    headers: { 'X-Data-Owner-Token': getPersistentOwnerToken() },
    body: formData,
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'Dataset upload failed')
  }

  return response.json()
}

const DATA_OWNER_TOKEN_KEY = 'qv_data_owner_token'
const PROJECT_OWNER_TOKEN_KEY = 'qv_project_owner_token'

export function setPersistentOwnerToken(token: string): void {
  const cleaned = token.trim()
  if (!cleaned) return
  localStorage.setItem(DATA_OWNER_TOKEN_KEY, cleaned)
  localStorage.setItem(PROJECT_OWNER_TOKEN_KEY, cleaned)
  sessionStorage.setItem(PROJECT_OWNER_TOKEN_KEY, cleaned)
}

export function getPersistentOwnerToken(): string {
  const existing = localStorage.getItem(DATA_OWNER_TOKEN_KEY)?.trim()
  if (existing) return existing

  const projectToken = (
    sessionStorage.getItem(PROJECT_OWNER_TOKEN_KEY) ||
    localStorage.getItem(PROJECT_OWNER_TOKEN_KEY) ||
    ''
  ).trim()
  const token = projectToken || crypto.randomUUID()
  setPersistentOwnerToken(token)
  return token
}

async function persistentDataRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('X-Data-Owner-Token', getPersistentOwnerToken())
  if (init.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.detail || 'Persistent workspace storage request failed')
  }
  return response.json() as Promise<T>
}

export function listStoredDatasets(): Promise<{ datasets: WorkspaceDataset[] }> {
  return persistentDataRequest('/api/datasets')
}

export function syncStoredDatasets(
  datasets: WorkspaceDataset[]
): Promise<{ datasets: WorkspaceDataset[] }> {
  return persistentDataRequest('/api/datasets/sync', {
    method: 'POST',
    body: JSON.stringify({ datasets }),
  })
}

export function getPersistentWorkspaceState(): Promise<{
  state: Record<string, unknown> | null
}> {
  return persistentDataRequest('/api/workspace/state')
}

export function savePersistentWorkspaceState(
  state: Record<string, unknown>
): Promise<{ status: string }> {
  return persistentDataRequest('/api/workspace/state', {
    method: 'PUT',
    body: JSON.stringify({ state }),
  })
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

export async function projectRequest<T>(
  path: string,
  ownerToken: string | undefined,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Content-Type', 'application/json')
  if (ownerToken) headers.set('X-Project-Owner-Token', ownerToken)
  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    const detail = error.detail
    throw new Error(
      typeof detail === 'string'
        ? detail
        : detail
          ? JSON.stringify(detail)
          : 'Project operation failed'
    )
  }
  return response.json() as Promise<T>
}

export function createProject(name: string, description: string, ownerToken?: string) {
  return projectRequest<{ project: ProjectRecord; owner_token: string }>(
    '/api/projects',
    ownerToken,
    { method: 'POST', body: JSON.stringify({ name, description }) }
  )
}

export function listProjects(ownerToken: string) {
  return projectRequest<{ projects: ProjectRecord[] }>(
    '/api/projects',
    ownerToken
  )
}

export function getProject(projectId: string, ownerToken: string) {
  return projectRequest<ProjectRecord>(
    `/api/projects/${encodeURIComponent(projectId)}`,
    ownerToken
  )
}

export function updateProject(
  projectId: string,
  ownerToken: string,
  patch: { name?: string; description?: string; archived?: boolean }
) {
  return projectRequest<ProjectRecord>(
    `/api/projects/${encodeURIComponent(projectId)}`,
    ownerToken,
    { method: 'PATCH', body: JSON.stringify(patch) }
  )
}

export function deleteProject(projectId: string, ownerToken: string) {
  return projectRequest<{ status: string }>(
    `/api/projects/${encodeURIComponent(projectId)}`,
    ownerToken,
    { method: 'DELETE' }
  )
}

export function saveProjectResource(
  projectId: string,
  ownerToken: string,
  resourceType: string,
  resource: Record<string, unknown>
) {
  return projectRequest<ProjectRecord>(
    `/api/projects/${encodeURIComponent(projectId)}/resources`,
    ownerToken,
    { method: 'POST', body: JSON.stringify({ resource_type: resourceType, resource }) }
  )
}

export function deleteProjectResource(
  projectId: string,
  ownerToken: string,
  resourceType: string,
  resourceId: string
) {
  return projectRequest<ProjectRecord>(
    `/api/projects/${encodeURIComponent(projectId)}/resources/${encodeURIComponent(resourceType)}/${encodeURIComponent(resourceId)}`,
    ownerToken,
    { method: 'DELETE' }
  )
}

export function executeProjectWorkflow(projectId: string, ownerToken: string, workflowId: string) {
  return projectRequest<Record<string, unknown>>(
    `/api/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(workflowId)}/execute`,
    ownerToken,
    { method: 'POST', body: '{}' }
  )
}

export function listProjectWorkflowRuns(projectId: string, ownerToken: string) {
  return projectRequest<{ runs: Record<string, unknown>[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/runs`,
    ownerToken
  )
}
