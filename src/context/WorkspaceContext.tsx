import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_PROFILE,
  SAMPLE_CHARTS,
  SAMPLE_DATASETS,
  SAMPLE_DOCUMENTS,
  SAMPLE_REPORTS,
  SAMPLE_WIDGETS,
} from '../data/sampleData'
import { generateInsights } from '../services/data-processing/analytics'
import { storage } from '../services/storage/storage'
import { AuthUser } from '../services/api'
import { useAuth } from './AuthContext'
import {
  applyWorkspaceSandbox,
  createWorkspace,
  discardWorkspaceSandbox,
  getPersistentWorkspaceState,
  getWorkspace,
  listStoredDatasets,
  savePersistentWorkspaceState,
  syncStoredDatasets,
  syncWorkspaceDatasets,
  undoWorkspaceApply,
  WorkspaceDataset,
  WorkspaceSession,
} from '../services/api'
import {
  ActivityItem,
  ChartConfig,
  DashboardWidget,
  Dataset,
  DocumentItem,
  GridLayoutItem,
  InsightItem,
  ReportDraft,
  Row,
  ToastItem,
  UserProfile,
} from '../types/workspace'

interface PersistedWorkspace {
  datasets: Dataset[]
  activeDatasetId: string
  charts: ChartConfig[]
  widgets: DashboardWidget[]
  layoutVersion?: number
  documents: DocumentItem[]
  reports: ReportDraft[]
  reportVersion?: number
  pinnedInsightIds: string[]
  dismissedInsightIds: string[]
  profile: UserProfile
  activity: ActivityItem[]
}

const STORAGE_KEY = 'workspace_v1'
const SESSION_ID_KEY = 'qv_sql_session_id'
const SESSION_TOKEN_KEY = 'qv_sql_session_token'
const CURRENT_LAYOUT_VERSION = 3
const CURRENT_REPORT_VERSION = 2

function arrangeWidgetsCleanly(widgets: DashboardWidget[]): DashboardWidget[] {
  const kpis = widgets.filter(w => w.kind === 'kpi')
  const chartWidgets = widgets.filter(w => w.kind === 'chart')
  const others = widgets.filter(w => w.kind !== 'kpi' && w.kind !== 'chart')

  const result: DashboardWidget[] = []
  let y = 0

  for (let i = 0; i < kpis.length; i += 4) {
    const row = kpis.slice(i, i + 4)
    const width = Math.floor(12 / row.length)
    row.forEach((item, idx) => {
      result.push({
        ...item,
        layout: {
          ...item.layout,
          i: item.id,
          x: idx * width,
          y,
          w: width,
          h: 2,
          minW: item.layout.minW ?? 2,
          minH: item.layout.minH ?? 2,
        },
      })
    })
    y += 2
  }

  for (let i = 0; i < chartWidgets.length; i += 2) {
    const row = chartWidgets.slice(i, i + 2)
    const width = row.length === 1 ? 12 : 6
    const h = 4
    row.forEach((item, idx) => {
      result.push({
        ...item,
        layout: {
          ...item.layout,
          i: item.id,
          x: idx * width,
          y,
          w: width,
          h,
          minW: item.layout.minW ?? 4,
          minH: item.layout.minH ?? 3,
        },
      })
    })
    y += h
  }

  for (const item of others) {
    const h = Math.max(2, item.layout.h || 2)
    result.push({
      ...item,
      layout: {
        ...item.layout,
        i: item.id,
        x: 0,
        y,
        w: 12,
        h,
        minW: item.layout.minW ?? 3,
        minH: item.layout.minH ?? 2,
      },
    })
    y += h
  }

  return result
}

function findNextGridSlot(widgets: DashboardWidget[], w: number, h: number, cols = 12): { x: number; y: number } {
  const maxY = widgets.reduce((max, item) => Math.max(max, item.layout.y + item.layout.h), 0)
  for (let y = 0; y <= maxY + 1; y++) {
    for (let x = 0; x <= cols - w; x++) {
      const overlaps = widgets.some(({ layout }) => {
        return x < layout.x + layout.w && x + w > layout.x && y < layout.y + layout.h && y + h > layout.y
      })
      if (!overlaps) return { x, y }
    }
  }
  return { x: 0, y: maxY }
}

function storageKeyForUser(userId?: string | null): string {
  return userId ? `${STORAGE_KEY}_${userId}` : `${STORAGE_KEY}_public`
}

function initialWorkspace(authUser?: AuthUser | null): PersistedWorkspace {
  const saved = authUser
    ? storage.get<Partial<PersistedWorkspace> | null>(storageKeyForUser(authUser.id), null)
    : null
  const datasets = saved?.datasets?.length ? saved.datasets : SAMPLE_DATASETS
  const rawWidgets = saved?.widgets ?? SAMPLE_WIDGETS
  const widgets =
    saved?.widgets && saved.layoutVersion !== CURRENT_LAYOUT_VERSION
      ? arrangeWidgetsCleanly(rawWidgets)
      : rawWidgets

  const rawReports = saved?.reports ?? SAMPLE_REPORTS
  const reports =
    saved?.reports && saved.reportVersion !== CURRENT_REPORT_VERSION
      ? rawReports.map(rep => {
          if (rep.id !== 'rep-q2-exec' || rep.sections.some(s => s.id === 'sec-4' || s.kind === 'watchlist')) {
            return rep
          }
          const catIdx = rep.sections.findIndex(s => s.id === 'sec-3' || s.chartId === 'chart-cat-share')
          const insertAt = catIdx >= 0 ? catIdx + 1 : rep.sections.length
          const nextSections = rep.sections.slice()
          nextSections.splice(insertAt, 0, {
            id: 'sec-4',
            kind: 'watchlist',
            title: 'Quality Watchlist',
          })
          return { ...rep, sections: nextSections }
        })
      : rawReports

  const baseProfile = saved?.profile ? { ...DEFAULT_PROFILE, ...saved.profile } : { ...DEFAULT_PROFILE }
  if (authUser) {
    baseProfile.name = authUser.full_name
    baseProfile.email = authUser.email
    baseProfile.role = authUser.role || baseProfile.role
    baseProfile.workspaceName = authUser.workspace_name || baseProfile.workspaceName
  }

  return {
    datasets,
    activeDatasetId:
      saved?.activeDatasetId && datasets.some(d => d.id === saved.activeDatasetId)
        ? saved.activeDatasetId
        : datasets[0].id,
    charts: saved?.charts ?? SAMPLE_CHARTS,
    widgets,
    layoutVersion: CURRENT_LAYOUT_VERSION,
    documents: saved?.documents ?? SAMPLE_DOCUMENTS,
    reports,
    reportVersion: CURRENT_REPORT_VERSION,
    pinnedInsightIds: saved?.pinnedInsightIds ?? [],
    dismissedInsightIds: saved?.dismissedInsightIds ?? [],
    profile: baseProfile,
    activity: saved?.activity ?? [
      {
        id: 'act-init-1',
        action: 'Workspace initialized',
        detail: 'Loaded 3 sample datasets, 3 documents, and 4 starter visualizations.',
        timestamp: new Date().toISOString(),
      },
    ],
  }
}

const toWorkspaceDataset = (dataset: Dataset): WorkspaceDataset => ({
  id: dataset.id,
  name: dataset.name,
  columns: dataset.columns,
  column_types: dataset.columnTypes,
  rows: dataset.rows,
  uploadedAt: dataset.uploadedAt,
  isSample: dataset.isSample,
  sheetNames: dataset.sheetNames,
  activeSheet: dataset.activeSheet,
  originalFileAvailable: dataset.originalFileAvailable,
})

const fromWorkspaceDataset = (dataset: WorkspaceDataset): Dataset => ({
  id: dataset.id,
  name: dataset.name,
  columns: dataset.columns,
  columnTypes: dataset.column_types,
  rows: dataset.rows,
  uploadedAt: dataset.uploadedAt ?? new Date().toISOString(),
  isSample: dataset.isSample,
  sheetNames: dataset.sheetNames,
  activeSheet: dataset.activeSheet,
  originalFileAvailable: dataset.originalFileAvailable,
})

function workspaceStatePatch(value: Record<string, unknown>): Partial<PersistedWorkspace> {
  const patch: Partial<PersistedWorkspace> = {}
  if (typeof value.activeDatasetId === 'string') patch.activeDatasetId = value.activeDatasetId
  if (Array.isArray(value.charts)) patch.charts = value.charts as ChartConfig[]
  if (Array.isArray(value.widgets)) patch.widgets = value.widgets as DashboardWidget[]
  if (typeof value.layoutVersion === 'number') patch.layoutVersion = value.layoutVersion
  if (Array.isArray(value.documents)) patch.documents = value.documents as DocumentItem[]
  if (Array.isArray(value.reports)) patch.reports = value.reports as ReportDraft[]
  if (typeof value.reportVersion === 'number') patch.reportVersion = value.reportVersion
  if (Array.isArray(value.pinnedInsightIds) && value.pinnedInsightIds.every(id => typeof id === 'string')) {
    patch.pinnedInsightIds = value.pinnedInsightIds as string[]
  }
  if (Array.isArray(value.dismissedInsightIds) && value.dismissedInsightIds.every(id => typeof id === 'string')) {
    patch.dismissedInsightIds = value.dismissedInsightIds as string[]
  }
  if (value.profile && typeof value.profile === 'object' && !Array.isArray(value.profile)) {
    patch.profile = { ...DEFAULT_PROFILE, ...value.profile as Partial<UserProfile> }
  }
  if (Array.isArray(value.activity)) patch.activity = value.activity as ActivityItem[]
  return patch
}

interface WorkspaceContextValue extends PersistedWorkspace {
  activeDataset: Dataset | undefined
  serverSession: WorkspaceSession | null
  serverSessionReady: boolean
  insights: InsightItem[]
  toasts: ToastItem[]
  notify: (message: string, tone?: ToastItem['tone']) => void
  dismissToast: (id: string) => void
  setActiveDatasetId: (id: string) => void
  addDataset: (ds: Dataset) => void
  removeDataset: (id: string) => void
  applyDatasetTransform: (id: string, nextColumns: string[], nextRows: Row[], label: string) => void
  undoDataset: (id: string) => void
  redoDataset: (id: string) => void
  saveChart: (chart: Omit<ChartConfig, 'id' | 'createdAt'> & { id?: string }) => ChartConfig
  deleteChart: (id: string) => void
  addWidget: (widget: Omit<DashboardWidget, 'id'>) => void
  removeWidget: (id: string) => void
  updateWidgetLayouts: (layouts: GridLayoutItem[]) => void
  autoGenerateDashboard: (datasetId: string) => void
  resetDashboardWidgets: () => void
  addDocument: (doc: DocumentItem) => void
  removeDocument: (id: string) => void
  togglePinInsight: (id: string) => void
  dismissInsight: (id: string) => void
  restoreInsights: () => void
  saveReport: (report: ReportDraft) => void
  createReport: (title?: string) => ReportDraft
  deleteReport: (id: string) => void
  updateProfile: (patch: Partial<UserProfile>) => void
  logActivity: (action: string, detail: string) => void
  resetDemoWorkspace: () => void
  syncServerDatasets: (datasets?: Dataset[]) => Promise<WorkspaceSession | null>
  applyServerSandbox: () => Promise<WorkspaceSession | null>
  discardServerSandbox: () => Promise<WorkspaceSession | null>
  undoServerApply: () => Promise<WorkspaceSession | null>
  refreshServerSession: () => Promise<WorkspaceSession | null>
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { user, authReady, isAuthenticated } = useAuth()
  const [state, setState] = useState<PersistedWorkspace>(() => initialWorkspace(user))
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [serverSession, setServerSession] = useState<WorkspaceSession | null>(null)
  const [serverSessionReady, setServerSessionReady] = useState(false)
  const [persistentStorageReady, setPersistentStorageReady] = useState(false)
  const sessionCreationRef = useRef<Promise<WorkspaceSession> | null>(null)
  const sessionRef = useRef<{ id: string; token: string } | null>(null)
  const activeUserIdRef = useRef<string | null>(user?.id ?? null)
  const syncServerDatasetsRef = useRef<
    ((datasets?: Dataset[]) => Promise<WorkspaceSession | null>) | null
  >(null)

  useEffect(() => {
    if (!user?.id) return
    // Strip heavy undo history beyond 5 steps before persisting per authenticated user
    const compactDatasets = state.datasets.map(d => ({
      ...d,
      history: d.history?.slice(-5),
      future: d.future?.slice(-5),
    }))
    storage.set(storageKeyForUser(user.id), { ...state, datasets: compactDatasets })
  }, [state, user?.id])

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
    setToasts(prev => [...prev.slice(-3), { id, message, tone }])
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id))
    }, 3600)
  }, [])

  useEffect(() => {
    if (!persistentStorageReady || !isAuthenticated || !user) return
    const timer = window.setTimeout(() => {
      const { datasets: _datasets, ...metadata } = state
      void savePersistentWorkspaceState(metadata).catch(error => {
        notify(error instanceof Error ? error.message : 'Could not save workspace metadata', 'error')
      })
    }, 400)
    return () => window.clearTimeout(timer)
  }, [isAuthenticated, notify, persistentStorageReady, state, user])

  const replaceDatasetsFromServer = useCallback((datasets: WorkspaceDataset[]) => {
    setState(prev => {
      const nextDatasets = datasets.map(fromWorkspaceDataset)
      const previousById = new Map(prev.datasets.map(dataset => [dataset.id, dataset]))
      const preservedDatasets = nextDatasets.map(nextDataset => {
        const previous = previousById.get(nextDataset.id)
        return previous
          ? {
              ...nextDataset,
              history: previous.history,
              future: previous.future,
            }
          : nextDataset
      })
      return {
        ...prev,
        datasets: preservedDatasets,
        activeDatasetId:
          preservedDatasets.some(dataset => dataset.id === prev.activeDatasetId)
            ? prev.activeDatasetId
            : preservedDatasets[0]?.id ?? prev.activeDatasetId,
      }
    })
  }, [])

  const ensureServerSession = useCallback(async (): Promise<WorkspaceSession | null> => {
    if (serverSession && sessionRef.current) return serverSession
    if (sessionCreationRef.current) return sessionCreationRef.current

    const storedId = sessionStorage.getItem(SESSION_ID_KEY)
    const storedToken = sessionStorage.getItem(SESSION_TOKEN_KEY)
    if (storedId && storedToken) {
      try {
        const restored = await getWorkspace(storedId, storedToken)
        if (!restored) throw new Error('Invalid workspace session')
        sessionRef.current = { id: storedId, token: storedToken }
        setServerSession(restored)
        setServerSessionReady(true)
        return restored
      } catch {
        sessionStorage.removeItem(SESSION_ID_KEY)
        sessionStorage.removeItem(SESSION_TOKEN_KEY)
        sessionRef.current = null
      }
    }

    sessionCreationRef.current = createWorkspace(
      state.datasets.map(toWorkspaceDataset)
    )
    try {
      const created = await sessionCreationRef.current
      if (!created.owner_token) throw new Error('Workspace owner token missing')
      sessionRef.current = { id: created.session_id, token: created.owner_token }
      sessionStorage.setItem(SESSION_ID_KEY, created.session_id)
      sessionStorage.setItem(SESSION_TOKEN_KEY, created.owner_token)
      setServerSession(created)
      setServerSessionReady(true)
      return created
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create workspace session', 'error')
      setServerSessionReady(true)
      return null
    } finally {
      sessionCreationRef.current = null
    }
  }, [notify, serverSession, state.datasets])

  const syncServerDatasets = useCallback(async (
    datasets?: Dataset[]
  ): Promise<WorkspaceSession | null> => {
    const session = await ensureServerSession()
    const credentials = sessionRef.current
    if (!session || !credentials) return null
    try {
      const source = datasets ?? state.datasets
      await syncStoredDatasets(source.map(toWorkspaceDataset))
      const synced = await syncWorkspaceDatasets(
        credentials.id,
        credentials.token,
        source.map(toWorkspaceDataset)
      )
      setServerSession(synced)
      return synced
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not synchronize workspace', 'error')
      return null
    }
  }, [ensureServerSession, notify, state.datasets])

  useEffect(() => {
    syncServerDatasetsRef.current = syncServerDatasets
  }, [syncServerDatasets])

  useEffect(() => {
    let cancelled = false

    const currentUserId = user?.id ?? null
    if (activeUserIdRef.current !== currentUserId) {
      activeUserIdRef.current = currentUserId
      sessionRef.current = null
      sessionCreationRef.current = null
      setServerSession(null)
      setServerSessionReady(false)
      setPersistentStorageReady(false)
      setState(initialWorkspace(user))
    }

    if (!authReady || !isAuthenticated || !user) {
      setPersistentStorageReady(false)
      setServerSession(null)
      setServerSessionReady(false)
      return () => {
        cancelled = true
      }
    }

    const restorePersistentWorkspace = async () => {
      const localInit = initialWorkspace(user)
      let storedDatasets: WorkspaceDataset[] = []
      let storedState: Record<string, unknown> | null = null
      try {
        const [datasetResponse, stateResponse] = await Promise.all([
          listStoredDatasets(),
          getPersistentWorkspaceState(),
        ])
        storedDatasets = datasetResponse.datasets
        storedState = stateResponse.state
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Could not restore persistent workspace data', 'error')
      }

      if (cancelled) return
      if (storedState) {
        const patch = workspaceStatePatch(storedState)
        setState(previous => ({
          ...previous,
          ...patch,
          datasets: previous.datasets,
          profile: {
            ...(patch.profile ?? previous.profile),
            name: user.full_name,
            email: user.email,
            role: patch.profile?.role || user.role,
            workspaceName: patch.profile?.workspaceName || user.workspace_name,
          },
        }))
        if (Array.isArray(storedState.sql_saved_queries)) {
          localStorage.setItem('qv_saved_sql_queries', JSON.stringify(storedState.sql_saved_queries))
        }
        if (Array.isArray(storedState.sql_history)) {
          localStorage.setItem('qv_sql_history', JSON.stringify(storedState.sql_history))
        }
      } else {
        setState(previous => ({
          ...previous,
          profile: {
            ...previous.profile,
            name: user.full_name,
            email: user.email,
            role: user.role || previous.profile.role,
            workspaceName: user.workspace_name || previous.profile.workspaceName,
          },
        }))
      }

      if (storedDatasets.length) replaceDatasetsFromServer(storedDatasets)
      setPersistentStorageReady(true)

      const existingSessionId = sessionStorage.getItem(SESSION_ID_KEY)
      const existingSessionToken = sessionStorage.getItem(SESSION_TOKEN_KEY)
      const session = await ensureServerSession()
      if (cancelled || !session) return
      const credentials = sessionRef.current
      if (!credentials) return
      const restoredExistingSession =
        Boolean(existingSessionToken) && existingSessionId === session.session_id

      const source = storedDatasets.length
        ? storedDatasets
        : session.working.length
          ? session.working
          : localInit.datasets.map(toWorkspaceDataset)

      try {
        if (!storedDatasets.length) await syncStoredDatasets(source)
        const synchronized = storedDatasets.length && !restoredExistingSession
          ? await syncWorkspaceDatasets(credentials.id, credentials.token, source)
          : session
        setServerSession(synchronized)
        if (synchronized.working.length) replaceDatasetsFromServer(synchronized.working)
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Could not synchronize restored datasets', 'error')
      }
    }

    void restorePersistentWorkspace()
    return () => {
      cancelled = true
    }
  }, [authReady, ensureServerSession, isAuthenticated, notify, replaceDatasetsFromServer, user])

  const applyServerSandbox = useCallback(async (): Promise<WorkspaceSession | null> => {
    const credentials = sessionRef.current
    if (!credentials) return null
    try {
      const applied = await applyWorkspaceSandbox(credentials.id, credentials.token)
      await syncStoredDatasets(applied.working)
      setServerSession(applied)
      replaceDatasetsFromServer(applied.working)
      notify('Sandbox changes applied to Working data', 'success')
      return applied
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not apply sandbox changes', 'error')
      return null
    }
  }, [notify, replaceDatasetsFromServer])

  const discardServerSandbox = useCallback(async (): Promise<WorkspaceSession | null> => {
    const credentials = sessionRef.current
    if (!credentials) return null
    try {
      const discarded = await discardWorkspaceSandbox(credentials.id, credentials.token)
      setServerSession(discarded)
      replaceDatasetsFromServer(discarded.working)
      notify('Sandbox discarded', 'info')
      return discarded
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not discard sandbox', 'error')
      return null
    }
  }, [notify, replaceDatasetsFromServer])

  const undoServerApply = useCallback(async (): Promise<WorkspaceSession | null> => {
    const credentials = sessionRef.current
    if (!credentials) return null
    try {
      const undone = await undoWorkspaceApply(credentials.id, credentials.token)
      await syncStoredDatasets(undone.working)
      setServerSession(undone)
      replaceDatasetsFromServer(undone.working)
      notify('Last applied workspace change undone', 'success')
      return undone
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not undo applied changes', 'error')
      return null
    }
  }, [notify, replaceDatasetsFromServer])

  const refreshServerSession = useCallback(async (): Promise<WorkspaceSession | null> => {
    const credentials = sessionRef.current
    if (!credentials) return null
    try {
      const refreshed = await getWorkspace(credentials.id, credentials.token)
      setServerSession(refreshed)
      return refreshed
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not refresh workspace', 'error')
      return null
    }
  }, [notify])

  const logActivity = useCallback((action: string, detail: string) => {
    setState(prev => ({
      ...prev,
      activity: [
        {
          id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          action,
          detail,
          timestamp: new Date().toISOString(),
        },
        ...prev.activity,
      ].slice(0, 25),
    }))
  }, [])

  const setActiveDatasetId = useCallback((id: string) => {
    setState(prev => ({ ...prev, activeDatasetId: id }))
  }, [])

  const addDataset = useCallback(
    (ds: Dataset) => {
      const nextDatasets = [ds, ...state.datasets]
      setState(prev => ({
        ...prev,
        datasets: nextDatasets,
        activeDatasetId: ds.id,
        activity: [
          {
            id: `act-${Date.now()}`,
            action: 'Uploaded dataset',
            detail: `${ds.name} (${ds.rows.length} rows × ${ds.columns.length} columns)`,
            timestamp: new Date().toISOString(),
          },
          ...prev.activity,
        ].slice(0, 25),
      }))
      notify(`Loaded "${ds.name}" (${ds.rows.length} rows)`, 'success')
      queueMicrotask(() => void syncServerDatasetsRef.current?.(nextDatasets))
    },
    [notify, state.datasets]
  )

  const removeDataset = useCallback(
    (id: string) => {
      setState(prev => {
        const remaining = prev.datasets.filter(d => d.id !== id)
        if (!remaining.length) return prev
        const next = {
          ...prev,
          datasets: remaining,
          activeDatasetId: prev.activeDatasetId === id ? remaining[0].id : prev.activeDatasetId,
        }
        queueMicrotask(() => void syncServerDatasetsRef.current?.(remaining))
        return next
      })
      notify('Dataset removed from workspace', 'info')
    },
    [notify]
  )

  const applyDatasetTransform = useCallback(
    (id: string, nextColumns: string[], nextRows: Row[], label: string) => {
      setState(prev => {
        const nextDatasets = prev.datasets.map(d => {
          if (d.id !== id) return d
          const prevSnap = { columns: d.columns, rows: d.rows, label }
          return {
            ...d,
            columns: nextColumns,
            rows: nextRows,
            history: [...(d.history ?? []), prevSnap].slice(-10),
            future: [],
          }
        })
        queueMicrotask(() => void syncServerDatasetsRef.current?.(nextDatasets))
        return {
          ...prev,
          datasets: nextDatasets,
          activity: [
          {
            id: `act-${Date.now()}`,
            action: 'Dataset transformed',
            detail: label,
            timestamp: new Date().toISOString(),
          },
          ...prev.activity,
          ].slice(0, 25),
        }
      })
      notify(label, 'success')
    },
    [notify]
  )

  const undoDataset = useCallback(
    (id: string) => {
      setState(prev => {
        const nextDatasets = prev.datasets.map(d => {
          if (d.id !== id || !d.history?.length) return d
          const last = d.history[d.history.length - 1]
          return {
            ...d,
            columns: last.columns,
            rows: last.rows,
            history: d.history.slice(0, -1),
            future: [...(d.future ?? []), { columns: d.columns, rows: d.rows, label: last.label }],
          }
        })
        queueMicrotask(() => void syncServerDatasetsRef.current?.(nextDatasets))
        return { ...prev, datasets: nextDatasets }
      })
      notify('Undid last dataset transform', 'info')
    },
    [notify]
  )

  const redoDataset = useCallback(
    (id: string) => {
      setState(prev => {
        const nextDatasets = prev.datasets.map(d => {
          if (d.id !== id || !d.future?.length) return d
          const next = d.future[d.future.length - 1]
          return {
            ...d,
            columns: next.columns,
            rows: next.rows,
            future: d.future.slice(0, -1),
            history: [...(d.history ?? []), { columns: d.columns, rows: d.rows, label: next.label }],
          }
        })
        queueMicrotask(() => void syncServerDatasetsRef.current?.(nextDatasets))
        return { ...prev, datasets: nextDatasets }
      })
      notify('Redid dataset transform', 'info')
    },
    [notify]
  )

  const saveChart = useCallback(
    (input: Omit<ChartConfig, 'id' | 'createdAt'> & { id?: string }): ChartConfig => {
      const chart: ChartConfig = {
        ...input,
        id: input.id ?? `chart-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        createdAt: new Date().toISOString(),
      }
      setState(prev => {
        const exists = prev.charts.some(c => c.id === chart.id)
        return {
          ...prev,
          charts: exists ? prev.charts.map(c => (c.id === chart.id ? chart : c)) : [chart, ...prev.charts],
          activity: [
            {
              id: `act-${Date.now()}`,
              action: exists ? 'Updated chart' : 'Saved chart',
              detail: `${chart.title} (${chart.chartType})`,
              timestamp: new Date().toISOString(),
            },
            ...prev.activity,
          ].slice(0, 25),
        }
      })
      notify(`Saved chart "${chart.title}"`, 'success')
      return chart
    },
    [notify]
  )

  const deleteChart = useCallback(
    (id: string) => {
      setState(prev => ({
        ...prev,
        charts: prev.charts.filter(c => c.id !== id),
        widgets: prev.widgets.filter(w => w.chartId !== id),
      }))
      notify('Chart deleted', 'info')
    },
    [notify]
  )

  const addWidget = useCallback(
    (widget: Omit<DashboardWidget, 'id'>) => {
      const id = `w-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
      setState(prev => {
        const slot =
          widget.layout.y >= 99
            ? findNextGridSlot(prev.widgets, widget.layout.w, widget.layout.h)
            : { x: widget.layout.x, y: widget.layout.y }
        return {
          ...prev,
          layoutVersion: CURRENT_LAYOUT_VERSION,
          widgets: [
            ...prev.widgets,
            { ...widget, id, layout: { ...widget.layout, i: id, x: slot.x, y: slot.y } },
          ],
        }
      })
      notify(`Pinned "${widget.title}" to Dashboard Workspace`, 'success')
    },
    [notify]
  )

  const removeWidget = useCallback((id: string) => {
    setState(prev => ({
      ...prev,
      widgets: prev.widgets.filter(w => w.id !== id),
    }))
  }, [])

  const updateWidgetLayouts = useCallback((layouts: GridLayoutItem[]) => {
    setState(prev => ({
      ...prev,
      widgets: prev.widgets.map(w => {
        const match = layouts.find(l => l.i === w.id)
        return match ? { ...w, layout: { ...w.layout, x: match.x, y: match.y, w: match.w, h: match.h } } : w
      }),
    }))
  }, [])

  const autoGenerateDashboard = useCallback(
    (datasetId: string) => {
      setState(prev => {
        const ds = prev.datasets.find(d => d.id === datasetId)
        if (!ds) return prev

        const numericCols = ds.columns.filter(c => ds.rows.some(r => typeof r[c] === 'number'))
        const catCols = ds.columns.filter(c => !numericCols.includes(c))
        const xPrimary = catCols[0] ?? ds.columns[0]
        const xSecondary = catCols[1] ?? xPrimary
        const yPrimary = numericCols[0] ?? ds.columns[0]
        const ySecondary = numericCols[1] ?? yPrimary

        const ts = Date.now()
        const c1: ChartConfig = {
          id: `chart-auto-${ts}-1`,
          title: `${yPrimary} by ${xPrimary}`,
          datasetId: ds.id,
          chartType: /month|date|period/i.test(xPrimary) ? 'area' : 'bar',
          xKey: xPrimary,
          yKey: yPrimary,
          aggregation: 'sum',
          sortOrder: /month|date|period/i.test(xPrimary) ? 'none' : 'desc',
          showGrid: true,
          showLegend: false,
          createdAt: new Date().toISOString(),
        }
        const c2: ChartConfig = {
          id: `chart-auto-${ts}-2`,
          title: `${ySecondary} Share by ${xSecondary}`,
          datasetId: ds.id,
          chartType: 'donut',
          xKey: xSecondary,
          yKey: ySecondary,
          aggregation: 'sum',
          sortOrder: 'desc',
          topN: 6,
          showGrid: false,
          showLegend: true,
          createdAt: new Date().toISOString(),
        }

        const kpiCols = numericCols.slice(0, 4)
        const kpiWidth = kpiCols.length ? Math.floor(12 / kpiCols.length) : 3
        const kpiWidgets: DashboardWidget[] = kpiCols.map((col, idx) => ({
          id: `w-auto-kpi-${ts}-${idx}`,
          kind: 'kpi',
          title: `Total ${col.replace(/_/g, ' ')}`,
          datasetId: ds.id,
          kpiMetric: { column: col, aggregation: 'sum', subtitle: ds.name },
          layout: {
            i: `w-auto-kpi-${ts}-${idx}`,
            x: idx * kpiWidth,
            y: 0,
            w: kpiWidth,
            h: 2,
            minW: 2,
            minH: 2,
          },
        }))

        const chartY = kpiWidgets.length ? 2 : 0
        const chartWidgets: DashboardWidget[] = [
          {
            id: `w-auto-c1-${ts}`,
            kind: 'chart',
            title: c1.title,
            chartId: c1.id,
            layout: { i: `w-auto-c1-${ts}`, x: 0, y: chartY, w: 6, h: 4, minW: 4, minH: 3 },
          },
          {
            id: `w-auto-c2-${ts}`,
            kind: 'chart',
            title: c2.title,
            chartId: c2.id,
            layout: { i: `w-auto-c2-${ts}`, x: 6, y: chartY, w: 6, h: 4, minW: 4, minH: 3 },
          },
        ]

        return {
          ...prev,
          charts: [c1, c2, ...prev.charts.filter(c => !c.id.startsWith('chart-auto-'))],
          widgets: [...kpiWidgets, ...chartWidgets],
          layoutVersion: CURRENT_LAYOUT_VERSION,
          activity: [
            {
              id: `act-${ts}`,
              action: 'Auto-generated dashboard',
              detail: `Created ${kpiWidgets.length} KPIs and 2 charts from ${ds.name}`,
              timestamp: new Date().toISOString(),
            },
            ...prev.activity,
          ].slice(0, 25),
        }
      })
      notify('Auto-generated dashboard from active dataset', 'success')
    },
    [notify]
  )

  const resetDashboardWidgets = useCallback(() => {
    setState(prev => ({
      ...prev,
      charts: prev.charts.some(c => c.id === 'chart-rev-month') ? prev.charts : [...SAMPLE_CHARTS, ...prev.charts],
      widgets: SAMPLE_WIDGETS,
      layoutVersion: CURRENT_LAYOUT_VERSION,
    }))
    notify('Restored default Dashboard Workspace', 'info')
  }, [notify])

  const addDocument = useCallback(
    (doc: DocumentItem) => {
      setState(prev => ({
        ...prev,
        documents: [doc, ...prev.documents],
        activity: [
          {
            id: `act-${Date.now()}`,
            action: 'Added document',
            detail: `${doc.name} (${doc.chunks.length} indexed sections)`,
            timestamp: new Date().toISOString(),
          },
          ...prev.activity,
        ].slice(0, 25),
      }))
      notify(`Added "${doc.name}" to Document Library`, 'success')
    },
    [notify]
  )

  const removeDocument = useCallback(
    (id: string) => {
      setState(prev => ({
        ...prev,
        documents: prev.documents.filter(d => d.id !== id),
      }))
      notify('Document removed', 'info')
    },
    [notify]
  )

  const togglePinInsight = useCallback((id: string) => {
    setState(prev => {
      const exists = prev.pinnedInsightIds.includes(id)
      return {
        ...prev,
        pinnedInsightIds: exists
          ? prev.pinnedInsightIds.filter(x => x !== id)
          : [...prev.pinnedInsightIds, id],
      }
    })
  }, [])

  const dismissInsight = useCallback((id: string) => {
    setState(prev => ({
      ...prev,
      dismissedInsightIds: [...prev.dismissedInsightIds, id],
    }))
  }, [])

  const restoreInsights = useCallback(() => {
    setState(prev => ({ ...prev, dismissedInsightIds: [] }))
    notify('Restored all dismissed insights', 'info')
  }, [notify])

  const saveReport = useCallback(
    (report: ReportDraft) => {
      setState(prev => {
        const exists = prev.reports.some(r => r.id === report.id)
        const updated = { ...report, updatedAt: new Date().toISOString() }
        return {
          ...prev,
          reports: exists ? prev.reports.map(r => (r.id === report.id ? updated : r)) : [updated, ...prev.reports],
        }
      })
      notify(`Saved report "${report.title}"`, 'success')
    },
    [notify]
  )

  const createReport = useCallback(
    (title = 'Untitled Executive Report'): ReportDraft => {
      const now = new Date().toISOString()
      const draft: ReportDraft = {
        id: `rep-${Date.now()}`,
        title,
        subtitle: 'Generated in Queryvance AI Workspace',
        author: state.profile.name,
        createdAt: now,
        updatedAt: now,
        sections: [
          {
            id: `sec-${Date.now()}-1`,
            kind: 'summary',
            title: 'Executive Summary',
            body: 'Summarize key findings, dataset metrics, and strategic next steps here.',
          },
        ],
      }
      setState(prev => ({
        ...prev,
        reports: [draft, ...prev.reports],
      }))
      notify('Created new report draft', 'success')
      return draft
    },
    [notify, state.profile.name]
  )

  const deleteReport = useCallback(
    (id: string) => {
      setState(prev => ({
        ...prev,
        reports: prev.reports.filter(r => r.id !== id),
      }))
      notify('Report deleted', 'info')
    },
    [notify]
  )

  const updateProfile = useCallback(
    (patch: Partial<UserProfile>) => {
      setState(prev => ({
        ...prev,
        profile: { ...prev.profile, ...patch },
      }))
      notify('Workspace settings updated', 'success')
    },
    [notify]
  )

  const resetDemoWorkspace = useCallback(() => {
    storage.remove(storageKeyForUser(user?.id))
    const resetDatasets = SAMPLE_DATASETS
    setState({
      datasets: resetDatasets,
      activeDatasetId: SAMPLE_DATASETS[0].id,
      charts: SAMPLE_CHARTS,
      widgets: SAMPLE_WIDGETS,
      layoutVersion: CURRENT_LAYOUT_VERSION,
      documents: SAMPLE_DOCUMENTS,
      reports: SAMPLE_REPORTS,
      reportVersion: CURRENT_REPORT_VERSION,
      pinnedInsightIds: [],
      dismissedInsightIds: [],
      profile: user
        ? {
            ...DEFAULT_PROFILE,
            name: user.full_name,
            email: user.email,
            role: user.role || DEFAULT_PROFILE.role,
            workspaceName: user.workspace_name || DEFAULT_PROFILE.workspaceName,
          }
        : DEFAULT_PROFILE,
      activity: [
        {
          id: `act-${Date.now()}`,
          action: 'Reset demo workspace',
          detail: 'Restored default datasets, charts, widgets, documents, and reports.',
          timestamp: new Date().toISOString(),
        },
      ],
    })
    queueMicrotask(() => void syncServerDatasetsRef.current?.(resetDatasets))
    notify('Workspace restored to starter datasets', 'success')
  }, [notify, user])

  const activeDataset = useMemo(
    () => state.datasets.find(d => d.id === state.activeDatasetId) ?? state.datasets[0],
    [state.datasets, state.activeDatasetId]
  )

  const insights = useMemo(() => {
    const raw = generateInsights(state.datasets)
    return raw
      .filter(i => !state.dismissedInsightIds.includes(i.id))
      .map(i => ({ ...i, pinned: state.pinnedInsightIds.includes(i.id) }))
  }, [state.datasets, state.dismissedInsightIds, state.pinnedInsightIds])

  const value: WorkspaceContextValue = {
    ...state,
    activeDataset,
    serverSession,
    serverSessionReady,
    insights,
    toasts,
    notify,
    dismissToast,
    setActiveDatasetId,
    addDataset,
    removeDataset,
    applyDatasetTransform,
    undoDataset,
    redoDataset,
    saveChart,
    deleteChart,
    addWidget,
    removeWidget,
    updateWidgetLayouts,
    autoGenerateDashboard,
    resetDashboardWidgets,
    addDocument,
    removeDocument,
    togglePinInsight,
    dismissInsight,
    restoreInsights,
    saveReport,
    createReport,
    deleteReport,
    updateProfile,
    logActivity,
    resetDemoWorkspace,
    syncServerDatasets,
    applyServerSandbox,
    discardServerSandbox,
    undoServerApply,
    refreshServerSession,
  }

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider')
  return ctx
}
