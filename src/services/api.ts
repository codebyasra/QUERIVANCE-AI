import { API_BASE_URL } from '../config/app'

const AUTH_TOKEN_KEY = 'qv_auth_token'
let unauthorizedHandler: (() => void) | null = null

export function getAuthToken(): string {
  return localStorage.getItem(AUTH_TOKEN_KEY)?.trim() ?? ''
}

export function setAuthToken(token: string): void {
  const cleaned = token.trim()
  if (cleaned) {
    localStorage.setItem(AUTH_TOKEN_KEY, cleaned)
  } else {
    localStorage.removeItem(AUTH_TOKEN_KEY)
  }
}

export function clearAuthToken(): void {
  localStorage.removeItem(AUTH_TOKEN_KEY)
}

export function registerAuthUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  const token = getAuthToken()
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  let response: Response
  try {
    const url = /^https?:\/\//i.test(path) ? path : `${API_BASE_URL}${path}`
    response = await fetch(url, {
      ...init,
      headers,
      credentials: 'include',
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Cannot reach the Queryvance backend at ${API_BASE_URL} (${message}). Ensure the FastAPI server is running and VITE_API_BASE_URL / CORS FRONTEND_ORIGINS are configured correctly.`
    )
  }
  if (response.status === 401 && token && !path.startsWith('/api/auth/login')) {
    unauthorizedHandler?.()
  }
  return response
}

export function authenticatedApiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return apiFetch(path, init)
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const raw = await response.text().catch(() => '')
  if (raw) {
    try {
      const error = JSON.parse(raw)
      const detail = error.detail
      if (typeof detail === 'string' && detail.trim()) return detail
      if (detail) return JSON.stringify(detail)
    } catch {
      // Non-JSON response (e.g., 502/503 proxy HTML)
    }
  }
  return response.status ? `${fallback} (HTTP ${response.status})` : fallback
}

// ---------------------------------------------------------------------------
// Authentication & Account API
// ---------------------------------------------------------------------------

export interface AuthUser {
  id: string
  full_name: string
  email: string
  role: string
  workspace_name: string
  created_at: string
  updated_at: string
}

export interface AuthSessionResponse {
  user: AuthUser
  access_token: string
  token_type: string
  expires_at: string
}

export async function registerAccount(
  fullName: string,
  email: string,
  password: string
): Promise<AuthSessionResponse> {
  const response = await apiFetch('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ full_name: fullName, email, password }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Could not create account'))
  }
  return response.json() as Promise<AuthSessionResponse>
}

export async function loginAccount(
  email: string,
  password: string
): Promise<AuthSessionResponse> {
  const response = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Invalid email or password'))
  }
  return response.json() as Promise<AuthSessionResponse>
}

export async function logoutAccount(): Promise<void> {
  const token = getAuthToken()
  if (!token) return
  const response = await apiFetch('/api/auth/logout', {
    method: 'POST',
    body: '{}',
  })
  if (!response.ok && response.status !== 401) {
    throw new Error(await readErrorMessage(response, 'Logout failed'))
  }
}

export async function fetchCurrentUser(): Promise<{ user: AuthUser }> {
  const response = await apiFetch('/api/auth/me')
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Session verification failed'))
  }
  return response.json() as Promise<{ user: AuthUser }>
}

export async function updateAccountProfile(patch: {
  full_name?: string
  role?: string
  workspace_name?: string
}): Promise<{ user: AuthUser }> {
  const response = await apiFetch('/api/auth/me', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Could not update account profile'))
  }
  return response.json() as Promise<{ user: AuthUser }>
}

export async function requestPasswordReset(email: string): Promise<{
  status: string
  message: string
  expires_in_minutes: number
  reset_token?: string
}> {
  const response = await apiFetch('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Password reset request failed'))
  }
  return response.json()
}

export async function confirmPasswordReset(
  email: string,
  token: string,
  newPassword: string
): Promise<{ status: string; message: string }> {
  const response = await apiFetch('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ email, token, new_password: newPassword }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Could not reset password'))
  }
  return response.json()
}

// ---------------------------------------------------------------------------
// AI Website Assistant API
// ---------------------------------------------------------------------------

export interface AssistantMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AssistantChatResponse {
  status: string
  reply: string
  suggested_routes?: { label: string; to: string }[]
}

export async function sendAssistantMessage(
  messages: AssistantMessage[],
  currentRoute?: string
): Promise<AssistantChatResponse> {
  const response = await apiFetch('/api/assistant/chat', {
    method: 'POST',
    body: JSON.stringify({ messages, current_route: currentRoute }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Assistant request failed'))
  }
  return response.json() as Promise<AssistantChatResponse>
}

// ---------------------------------------------------------------------------
// Existing Workspace, Dataset, SQL & Project APIs (Authenticated)
// ---------------------------------------------------------------------------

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
  const response = await apiFetch('/api/sql/classify', {
    method: 'POST',
    body: JSON.stringify({ sql }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'SQL classification failed'))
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
  const response = await apiFetch('/api/sql/convert', {
    method: 'POST',
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Could not convert the instruction to SQL'))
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
  const response = await apiFetch('/api/health')
  if (!response.ok) {
    throw new Error('Backend connection failed')
  }
  return response.json()
}

export async function uploadDataset(file: File) {
  const formData = new FormData()
  formData.append('file', file)

  const response = await apiFetch('/api/datasets/upload', {
    method: 'POST',
    headers: { 'X-Data-Owner-Token': getPersistentOwnerToken() },
    body: formData,
  })

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Dataset upload failed'))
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
  const response = await apiFetch(path, { ...init, headers })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Persistent workspace storage request failed'))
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
  const response = await apiFetch('/api/datasets/query', {
    method: 'POST',
    body: JSON.stringify(question ? { rows, sql, question } : { rows, sql }),
  })

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'SQL query failed'))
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
  const response = await apiFetch('/api/datasets/analyst', {
    method: 'POST',
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Analyst operation failed'))
  }

  return response.json() as Promise<AnalystResponse>
}

async function workspaceRequest<T>(
  path: string,
  ownerToken?: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers)
  if (ownerToken) headers.set('X-Workspace-Owner-Token', ownerToken)
  const response = await apiFetch(path, { ...init, headers })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Workspace operation failed'))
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
  if (ownerToken) headers.set('X-Project-Owner-Token', ownerToken)
  const response = await apiFetch(path, { ...init, headers })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Project operation failed'))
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
