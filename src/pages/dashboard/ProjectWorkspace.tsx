import { FormEvent, useEffect, useMemo, useState } from 'react'
import {
  Archive,
  ArrowLeft,
  BarChart3,
  CalendarDays,
  ChevronRight,
  Clock3,
  Code2,
  Copy,
  Database,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Workflow,
  X,
} from 'lucide-react'
import { ChartRenderer } from '../../components/common/ChartRenderer'
import { computeKPI, formatNumber } from '../../services/data-processing/analytics'
import { useAuth } from '../../context/AuthContext'
import { useWorkspace } from '../../context/WorkspaceContext'
import { AggregationType } from '../../types/workspace'
import {
  createProject,
  deleteProject,
  deleteProjectResource,
  executeProjectWorkflow,
  getProject,
  listProjectWorkflowRuns,
  listProjects,
  ProjectRecord,
  saveProjectResource,
  getPersistentOwnerToken,
  setPersistentOwnerToken,
  updateProject,
} from '../../services/api'

const PROJECT_TOKEN_KEY = 'qv_project_owner_token'
const ACTIVE_PROJECT_KEY = 'qv_project_active_id'

const projectSections = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'datasets', label: 'Datasets', icon: Database },
  { id: 'saved_queries', label: 'Saved SQL Queries', icon: Code2 },
  { id: 'visualizations', label: 'Visualizations', icon: BarChart3 },
  { id: 'dashboards', label: 'Dashboards', icon: LayoutDashboard },
  { id: 'workflows', label: 'Workflows', icon: Workflow },
  { id: 'reports', label: 'Reports', icon: FileText },
] as const

type ProjectSection = typeof projectSections[number]['id']
type ProjectFilter = 'all' | 'active' | 'archived'

function getStoredProjectToken() {
  const token = getPersistentOwnerToken()
  localStorage.setItem(PROJECT_TOKEN_KEY, token)
  sessionStorage.setItem(PROJECT_TOKEN_KEY, token)
  return token
}

function getProjectTokenCandidates(preferred?: string) {
  return Array.from(new Set([
    preferred,
    sessionStorage.getItem(PROJECT_TOKEN_KEY),
    localStorage.getItem(PROJECT_TOKEN_KEY),
  ].map(token => token?.trim()).filter((token): token is string => Boolean(token))))
}

function formatUpdatedAt(value?: string) {
  if (!value) return 'Not updated yet'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not updated yet'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}

function getResourceCount(project: ProjectRecord, key: keyof ProjectRecord['resources']) {
  const value = project.resources?.[key]
  return Array.isArray(value) ? value.length : 0
}

function getProjectResourceCounts(project: ProjectRecord) {
  return [
    { key: 'datasets', label: 'Datasets', count: getResourceCount(project, 'datasets'), icon: Database },
    { key: 'saved_queries', label: 'SQL queries', count: getResourceCount(project, 'saved_queries'), icon: Code2 },
    { key: 'visualizations', label: 'Charts', count: getResourceCount(project, 'visualizations'), icon: BarChart3 },
    { key: 'dashboards', label: 'Dashboards', count: getResourceCount(project, 'dashboards'), icon: LayoutDashboard },
    { key: 'workflows', label: 'Workflows', count: getResourceCount(project, 'workflows'), icon: Workflow },
    { key: 'reports', label: 'Reports', count: getResourceCount(project, 'reports'), icon: FileText },
  ]
}

export default function ProjectWorkspace() {
  const { user } = useAuth()
  const { datasets, charts, reports, activeDataset, notify } = useWorkspace()
  const [ownerToken, setOwnerToken] = useState(getStoredProjectToken)
  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [selectedId, setSelectedId] = useState(
    () => localStorage.getItem(ACTIVE_PROJECT_KEY) ?? ''
  )
  const [project, setProject] = useState<ProjectRecord | null>(null)
  const [section, setSection] = useState<ProjectSection>('overview')
  const [filter, setFilter] = useState<ProjectFilter>('all')
  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [createName, setCreateName] = useState('')
  const [createDescription, setCreateDescription] = useState('')
  const [ownerTokenInput, setOwnerTokenInput] = useState('')
  const [projectLoadError, setProjectLoadError] = useState('')
  const [dashboardTitle, setDashboardTitle] = useState('')
  const [selectedChartId, setSelectedChartId] = useState(charts[0]?.id ?? '')
  const [dashboardWidth, setDashboardWidth] = useState(12)
  const [dashboardHeight, setDashboardHeight] = useState(6)
  const [dashboardKpiTitle, setDashboardKpiTitle] = useState('Total Revenue')
  const [dashboardKpiColumn, setDashboardKpiColumn] = useState('')
  const [dashboardKpiAgg, setDashboardKpiAgg] = useState<AggregationType>('sum')
  const [dashboardFilter, setDashboardFilter] = useState('')
  const [workflowName, setWorkflowName] = useState('')
  const [workflowDatasetId, setWorkflowDatasetId] = useState(activeDataset?.id ?? '')
  const [workflowSql, setWorkflowSql] = useState('SELECT * FROM dataset')
  const [runs, setRuns] = useState<Record<string, unknown>[]>([])
  const [loadingProjects, setLoadingProjects] = useState(false)
  const [loadingProject, setLoadingProject] = useState(false)

  const refreshProjects = async (token = ownerToken): Promise<boolean> => {
    const tokenCandidates = getProjectTokenCandidates(token)
    if (!tokenCandidates.length) {
      setProjects([])
      setProject(null)
      setProjectLoadError('')
      setLoadingProjects(false)
      return false
    }

    setLoadingProjects(true)
    setProjectLoadError('')
    let lastError: unknown
    let receivedEmptyList = false
    try {
      for (const candidate of tokenCandidates) {
        try {
          const response = await listProjects(candidate)
          if (!Array.isArray(response.projects)) {
            throw new Error('Project API returned an invalid response: expected a projects array.')
          }
          if (!response.projects.length) {
            receivedEmptyList = true
            continue
          }

          setProjects(response.projects)
          localStorage.setItem(PROJECT_TOKEN_KEY, candidate)
          sessionStorage.setItem(PROJECT_TOKEN_KEY, candidate)
          setPersistentOwnerToken(candidate)
          setOwnerToken(candidate)

          if (selectedId && !response.projects.some(item => item.id === selectedId)) {
            setSelectedId('')
            setProject(null)
            localStorage.removeItem(ACTIVE_PROJECT_KEY)
          }
          setProjectLoadError('')
          return true
        } catch (error) {
          lastError = error
        }
      }

      setProjects([])
      setProject(null)
      if (receivedEmptyList) {
        setProjectLoadError('')
        return true
      } else {
        throw lastError instanceof Error ? lastError : new Error('Project API request failed.')
      }
      return false
    } catch (error) {
      setProjects([])
      setProject(null)
      const message = error instanceof Error ? error.message : 'Could not load projects'
      setProjectLoadError(`Projects could not be loaded: ${message}`)
      notify(message, 'error')
      return false
    } finally {
      setLoadingProjects(false)
    }
  }

  useEffect(() => {
    void refreshProjects(ownerToken)
  }, [ownerToken, user?.id])

  useEffect(() => {
    if (!selectedId || !ownerToken) {
      setProject(null)
      return
    }
    setLoadingProject(true)
    getProject(selectedId, ownerToken)
      .then(next => {
        setProject(next)
        setProjectLoadError('')
      })
      .catch(error => {
        setProject(null)
        const message = error instanceof Error ? error.message : 'Could not load project'
        setProjectLoadError(`Project could not be opened: ${message}`)
        notify(message, 'error')
      })
      .finally(() => setLoadingProject(false))
  }, [selectedId, ownerToken])

  useEffect(() => {
    if (!selectedId || !ownerToken || section !== 'workflows') return
    listProjectWorkflowRuns(selectedId, ownerToken)
      .then(response => setRuns(response.runs))
      .catch(error => notify(error instanceof Error ? error.message : 'Could not load workflow history', 'error'))
  }, [selectedId, ownerToken, section])

  const filteredProjects = useMemo(() => {
    const query = search.trim().toLowerCase()
    return projects.filter(item => {
      if (filter === 'active' && item.archived) return false
      if (filter === 'archived' && !item.archived) return false
      return !query || `${item.name} ${item.description}`.toLowerCase().includes(query)
    })
  }, [filter, projects, search])

  const openProject = (id: string) => {
    setSelectedId(id)
    setSection('overview')
    localStorage.setItem(ACTIVE_PROJECT_KEY, id)
  }

  const backToProjects = () => {
    setSelectedId('')
    setProject(null)
    localStorage.removeItem(ACTIVE_PROJECT_KEY)
  }

  const selectSection = (next: ProjectSection) => setSection(next)

  const create = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!createName.trim()) {
      notify('Project name is required', 'error')
      return
    }
    try {
      const response = await createProject(createName, createDescription, ownerToken || undefined)
      localStorage.setItem(PROJECT_TOKEN_KEY, response.owner_token)
      sessionStorage.setItem(PROJECT_TOKEN_KEY, response.owner_token)
      setOwnerToken(response.owner_token)
      setProjects(current => [response.project, ...current])
      setCreateName('')
      setCreateDescription('')
      setCreateOpen(false)
      openProject(response.project.id)
      setProject(response.project)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create project', 'error')
    }
  }

  const restoreProjectAccess = async () => {
    const token = ownerTokenInput.trim()
    if (!token) {
      setProjectLoadError('Enter the project owner token to restore access.')
      return
    }
    await refreshProjects(token)
    setOwnerTokenInput('')
    setRecoveryOpen(false)
  }

  const copyProjectAccess = async () => {
    if (!ownerToken) return
    try {
      await navigator.clipboard.writeText(ownerToken)
      notify('Project access token copied. Treat it as a password.', 'success')
    } catch {
      setProjectLoadError('Could not copy the project access token. Check browser clipboard permissions.')
    }
  }

  const renameProject = async (target: ProjectRecord) => {
    const name = window.prompt('Rename project', target.name)?.trim()
    if (!name) return
    try {
      const updated = await updateProject(target.id, ownerToken, { name })
      setProjects(current => current.map(item => item.id === updated.id ? updated : item))
      if (project?.id === updated.id) setProject(updated)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not rename project', 'error')
    }
  }

  const archiveProject = async (target: ProjectRecord) => {
    try {
      const updated = await updateProject(target.id, ownerToken, { archived: !target.archived })
      setProjects(current => current.map(item => item.id === updated.id ? updated : item))
      if (project?.id === updated.id) setProject(updated)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not update project status', 'error')
    }
  }

  const removeProject = async (target: ProjectRecord) => {
    if (!window.confirm(`Delete "${target.name}" and all project resources?`)) return
    try {
      await deleteProject(target.id, ownerToken)
      setProjects(current => current.filter(item => item.id !== target.id))
      if (selectedId === target.id) backToProjects()
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete project', 'error')
    }
  }

  const saveResource = async (resourceType: string, resource: Record<string, unknown>) => {
    if (!project || !ownerToken) return
    try {
      const updated = await saveProjectResource(project.id, ownerToken, resourceType, resource)
      setProject(updated)
      setProjects(current => current.map(item => item.id === updated.id ? updated : item))
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save resource', 'error')
    }
  }

  const removeResource = async (resourceType: string, resourceId: string) => {
    if (!project || !ownerToken) return
    try {
      const updated = await deleteProjectResource(project.id, ownerToken, resourceType, resourceId)
      setProject(updated)
      setProjects(current => current.map(item => item.id === updated.id ? updated : item))
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not remove resource', 'error')
    }
  }

  const addActiveDataset = () => {
    if (!activeDataset) return
    void saveResource('datasets', {
      id: activeDataset.id,
      name: activeDataset.name,
      columns: activeDataset.columns,
      uploadedAt: activeDataset.uploadedAt,
    })
  }

  const addSavedQueries = () => {
    try {
      const saved = JSON.parse(localStorage.getItem('qv_saved_sql_queries') ?? '[]') as Record<string, unknown>[]
      for (const query of saved) void saveResource('saved_queries', query)
    } catch {
      notify('Could not read saved SQL queries', 'error')
    }
  }

  const addExistingVisualizations = () => {
    for (const chart of charts) {
      void saveResource('visualizations', {
        id: chart.id,
        title: chart.title,
        datasetId: chart.datasetId,
        chartType: chart.chartType,
        xKey: chart.xKey,
        yKey: chart.yKey,
        aggregation: chart.aggregation,
        sortOrder: chart.sortOrder,
        topN: chart.topN,
      })
    }
  }

  const addExistingReports = () => {
    for (const report of reports) {
      void saveResource('reports', {
        id: report.id,
        title: report.title,
        subtitle: report.subtitle,
        author: report.author,
        sections: report.sections,
      })
    }
  }

  const saveDashboard = () => {
    if (!dashboardTitle.trim()) {
      notify('Dashboard title is required', 'error')
      return
    }
    const chart = charts.find(item => item.id === selectedChartId)
    if (!chart) {
      notify('Select a saved chart', 'error')
      return
    }
    const existing = project?.resources.dashboards[0]
    const kpiColumn =
      dashboardKpiColumn ||
      activeDataset?.columns.find(column =>
        activeDataset.rows.some(row => typeof row[column] === 'number')
      ) ||
      activeDataset?.columns[0]
    const widgets: Record<string, unknown>[] = [
      {
        id: String((existing?.widgets as Record<string, unknown>[] | undefined)?.[0]?.id ?? `widget-${Date.now()}`),
        kind: 'chart',
        chartId: chart.id,
        title: chart.title,
        layout: { x: 0, y: 0, w: dashboardWidth, h: dashboardHeight },
      },
    ]
    if (kpiColumn && activeDataset) {
      widgets.unshift({
        id: `kpi-${Date.now()}`,
        kind: 'kpi',
        title: dashboardKpiTitle,
        datasetId: activeDataset.id,
        kpiMetric: { column: kpiColumn, aggregation: dashboardKpiAgg },
        layout: { x: 0, y: 0, w: 3, h: 2 },
      })
    }
    void saveResource('dashboards', {
      id: existing?.id,
      title: dashboardTitle,
      widgets,
      filters: dashboardFilter
        ? [{ id: `filter-${Date.now()}`, label: 'Data filter', value: dashboardFilter }]
        : [],
    })
    setDashboardTitle('')
  }

  const saveWorkflow = async () => {
    if (!workflowName.trim()) {
      notify('Workflow name is required', 'error')
      return
    }
    if (!project || !ownerToken) return

    const chart = charts.find(item => item.id === selectedChartId)
    if (chart) {
      await saveProjectResource(project.id, ownerToken, 'visualizations', {
        id: chart.id,
        title: chart.title,
        datasetId: chart.datasetId,
        chartType: chart.chartType,
        xKey: chart.xKey,
        yKey: chart.yKey,
        aggregation: chart.aggregation,
      })
    }
    if (!project.resources.dashboards.length) {
      await saveProjectResource(project.id, ownerToken, 'dashboards', {
        id: `dashboard-${Date.now()}`,
        title: 'Workflow Dashboard',
        widgets: chart ? [{ id: `widget-${Date.now()}`, kind: 'chart', chartId: chart.id, title: chart.title, layout: { x: 0, y: 0, w: 12, h: 6 } }] : [],
        filters: [],
      })
    }
    if (!project.resources.reports.length && reports[0]) {
      await saveProjectResource(project.id, ownerToken, 'reports', {
        id: reports[0].id,
        title: reports[0].title,
        subtitle: reports[0].subtitle,
        author: reports[0].author,
        sections: reports[0].sections,
      })
    }
    const refreshed = await getProject(project.id, ownerToken)
    const dashboardId = refreshed.resources.dashboards[0]?.id
    const reportId = refreshed.resources.reports[0]?.id
    await saveResource('workflows', {
      name: workflowName,
      dataset_id: workflowDatasetId,
      stages: [
        { kind: 'dataset', dataset_id: workflowDatasetId },
        { kind: 'clean' },
        { kind: 'sql', sql: workflowSql },
        { kind: 'visualization', chart_id: chart?.id },
        { kind: 'dashboard', dashboard_id: dashboardId },
        { kind: 'report', report_id: reportId },
      ],
    })
    setWorkflowName('')
  }

  const executeWorkflow = async (workflowId: string) => {
    if (!project || !ownerToken) return
    try {
      const result = await executeProjectWorkflow(project.id, ownerToken, workflowId)
      notify(
        result.status === 'success'
          ? 'Workflow completed successfully'
          : `Workflow failed: ${String((result.error as string) ?? 'Unknown error')}`,
        result.status === 'success' ? 'success' : 'error'
      )
      const response = await listProjectWorkflowRuns(project.id, ownerToken)
      setRuns(response.runs)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not execute workflow', 'error')
    }
  }

  const renderResourceEmpty = (label: string, action?: () => void, actionLabel?: string) => (
    <div className="rounded-2xl border border-dashed border-line bg-surface/50 px-6 py-10 text-center">
      <FolderKanban className="mx-auto text-muted" size={28} />
      <p className="mt-3 font-semibold">No {label.toLowerCase()} in this project yet</p>
      {action && actionLabel && (
        <button type="button" className="btn-ghost mt-3" onClick={action}>
          <Plus size={15} /> {actionLabel}
        </button>
      )}
    </div>
  )

  const renderDashboard = () => (
    <div className="space-y-5">
      <section className="card p-5">
        <div className="mb-4">
          <h3 className="font-bold">Create a dashboard</h3>
          <p className="mt-1 text-sm text-muted">Compose a project dashboard from your saved charts and dataset KPIs.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <input value={dashboardTitle} onChange={event => setDashboardTitle(event.target.value)} className="input" placeholder="Dashboard name" />
          <select value={selectedChartId} onChange={event => setSelectedChartId(event.target.value)} className="input" aria-label="Dashboard chart">
            {charts.map(chart => <option key={chart.id} value={chart.id}>{chart.title}</option>)}
            {!charts.length && <option value="">No saved charts available</option>}
          </select>
          <select value={dashboardKpiColumn} onChange={event => setDashboardKpiColumn(event.target.value)} className="input" aria-label="KPI column">
            <option value="">Automatic KPI column</option>
            {activeDataset?.columns.map(column => <option key={column} value={column}>{column}</option>)}
          </select>
          <button type="button" className="btn-primary" onClick={saveDashboard} disabled={!charts.length}>
            <Plus size={15} /> Create dashboard
          </button>
        </div>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-muted">Dashboard layout and KPI options</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input value={dashboardKpiTitle} onChange={event => setDashboardKpiTitle(event.target.value)} className="input" placeholder="KPI title" />
            <select value={dashboardKpiAgg} onChange={event => setDashboardKpiAgg(event.target.value as AggregationType)} className="input" aria-label="KPI aggregation">
              <option value="sum">Sum</option><option value="avg">Average</option><option value="count">Count</option><option value="min">Minimum</option><option value="max">Maximum</option>
            </select>
            <select value={dashboardWidth} onChange={event => setDashboardWidth(Number(event.target.value))} className="input" aria-label="Dashboard width">
              <option value={6}>Half width</option><option value={12}>Full width</option>
            </select>
            <select value={dashboardHeight} onChange={event => setDashboardHeight(Number(event.target.value))} className="input" aria-label="Dashboard height">
              <option value={4}>Small height</option><option value={6}>Medium height</option><option value={8}>Large height</option>
            </select>
            <input value={dashboardFilter} onChange={event => setDashboardFilter(event.target.value)} className="input sm:col-span-2" placeholder="Optional filter label" />
          </div>
        </details>
      </section>

      {project?.resources.dashboards.length ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {project.resources.dashboards.map(dashboard => (
            <article key={String(dashboard.id)} className="card overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <div>
                  <h3 className="font-bold">{String(dashboard.title)}</h3>
                  <p className="mt-1 text-xs text-muted">
                    {(dashboard.widgets as Record<string, unknown>[] | undefined)?.length ?? 0} widgets
                  </p>
                </div>
                <button type="button" className="btn-ghost text-xs text-red-500" onClick={() => void removeResource('dashboards', String(dashboard.id))}>
                  <Trash2 size={14} /> Remove
                </button>
              </div>
              {Array.isArray(dashboard.filters) && dashboard.filters.length > 0 && (
                <div className="flex flex-wrap gap-2 px-5 pt-4">
                  {(dashboard.filters as Record<string, unknown>[]).map(item => (
                    <span key={String(item.id)} className="rounded-full border border-line px-3 py-1 text-xs text-muted">
                      {String(item.label)}: {String(item.value)}
                    </span>
                  ))}
                </div>
              )}
              <div className="space-y-3 p-5">
                {((dashboard.widgets as Record<string, unknown>[] | undefined) ?? []).map(widget => {
                  if (widget.kind === 'kpi') {
                    const metric = widget.kpiMetric as { column: string; aggregation: AggregationType } | undefined
                    const source = datasets.find(item => item.id === widget.datasetId) ?? activeDataset
                    const value = source && metric ? computeKPI(source, metric.column, metric.aggregation) : 0
                    return (
                      <div key={String(widget.id)} className="rounded-xl border border-line bg-surface p-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{String(widget.title)}</p>
                        <p className="mt-2 text-2xl font-black">{formatNumber(value)}</p>
                      </div>
                    )
                  }
                  const chart = charts.find(item => item.id === widget.chartId)
                  if (!chart) return null
                  const layout = widget.layout as Record<string, unknown> | undefined
                  const height = Math.max(220, Number(layout?.h ?? 6) * 45)
                  return (
                    <div key={String(widget.id)} className="rounded-xl border border-line p-3">
                      <ChartRenderer config={chart} dataset={datasets.find(item => item.id === chart.datasetId)} height={height} />
                    </div>
                  )
                })}
              </div>
            </article>
          ))}
        </div>
      ) : renderResourceEmpty('Dashboards')}
    </div>
  )

  return (
    <main className="space-y-6">
      {!selectedId ? (
        <>
          <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand">Workspace</p>
              <h1 className="mt-1 text-3xl font-black tracking-tight">Project Workspace</h1>
              <p className="mt-2 max-w-2xl text-sm text-muted">
                Keep datasets, SQL, dashboards, workflows, and reports organized by project.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn-ghost text-sm" onClick={() => setRecoveryOpen(true)}>
                Access recovery
              </button>
              <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
                <Plus size={16} /> Create Project
              </button>
            </div>
          </header>

          {projectLoadError && (
            <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600">
              {projectLoadError}
            </div>
          )}

          <section className="card p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative w-full lg:max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={16} />
                <input
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  className="input pl-9"
                  placeholder="Search projects"
                  aria-label="Search projects"
                />
              </div>
              <div className="flex items-center gap-2">
                {(['all', 'active', 'archived'] as const).map(item => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setFilter(item)}
                    className={`rounded-lg px-3 py-2 text-sm font-semibold capitalize transition ${
                      filter === item ? 'bg-brand text-white' : 'text-muted hover:bg-surface'
                    }`}
                  >
                    {item}
                  </button>
                ))}
                <span className="ml-1 text-xs text-muted">{filteredProjects.length} projects</span>
              </div>
            </div>
          </section>

          {loadingProjects && !projects.length ? (
            <div className="card flex items-center justify-center gap-3 p-12 text-sm text-muted">
              <RefreshCw className="animate-spin" size={16} /> Loading projects…
            </div>
          ) : filteredProjects.length ? (
            <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredProjects.map(item => (
                <article key={item.id} className="card group flex min-h-[245px] flex-col p-5 transition hover:-translate-y-0.5 hover:border-brand/50 hover:shadow-lg">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                        <FolderKanban size={20} />
                      </div>
                      <div className="min-w-0">
                        <h2 className="truncate text-base font-bold">{item.name}</h2>
                        <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          item.archived ? 'bg-surface text-muted' : 'bg-emerald-500/10 text-emerald-600'
                        }`}>
                          {item.archived ? 'Archived' : 'Active'}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" className="btn-primary px-3 py-2 text-xs" onClick={() => openProject(item.id)}>
                        Open <ChevronRight size={14} />
                      </button>
                      <button
                        type="button"
                        className="rounded-lg p-2 text-muted hover:bg-surface hover:text-primary"
                        aria-label={`Rename ${item.name}`}
                        title="Rename project"
                        onClick={() => void renameProject(item)}
                      >
                        <span className="text-xs font-semibold">Rename</span>
                      </button>
                    </div>
                  </div>
                  <p className="mt-4 line-clamp-2 min-h-10 text-sm text-muted">
                    {item.description || 'No description added.'}
                  </p>
                  <div className="mt-4 grid grid-cols-3 gap-y-3 border-y border-line py-4">
                    {getProjectResourceCounts(item).map(count => (
                      <div key={count.key} className="flex items-center gap-2 text-xs text-muted">
                        <count.icon size={14} className="shrink-0" />
                        <span><strong className="text-primary">{count.count}</strong> {count.label}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                    <span className="flex items-center gap-1.5 text-xs text-muted">
                      <CalendarDays size={13} /> Updated {formatUpdatedAt(item.updated_at)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button type="button" className="btn-ghost text-xs" onClick={() => void archiveProject(item)}>
                        <Archive size={13} /> {item.archived ? 'Restore' : 'Archive'}
                      </button>
                      <button type="button" className="btn-ghost text-xs text-red-500" onClick={() => void removeProject(item)} aria-label={`Delete ${item.name}`}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </section>
          ) : (
            <section className="card flex flex-col items-center px-6 py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand/10 text-brand">
                <FolderKanban size={26} />
              </div>
              <h2 className="mt-4 text-lg font-bold">
                {projects.length ? 'No matching projects' : 'Start with a project'}
              </h2>
              <p className="mt-2 max-w-md text-sm text-muted">
                {projects.length
                  ? 'Try another search or project filter.'
                  : 'Projects bring your analysis resources together in one organized workspace.'}
              </p>
              {!projects.length && (
                <button type="button" className="btn-primary mt-5" onClick={() => setCreateOpen(true)}>
                  <Plus size={16} /> Create your first project
                </button>
              )}
            </section>
          )}
        </>
      ) : (
        <>
          <header className="space-y-4">
            <button type="button" className="inline-flex items-center gap-2 text-sm font-semibold text-muted hover:text-primary" onClick={backToProjects}>
              <ArrowLeft size={16} /> All projects
            </button>
            {project ? (
              <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span>Projects</span><ChevronRight size={13} /><span>{project.archived ? 'Archived' : 'Active'}</span>
                  </div>
                  <h1 className="mt-2 truncate text-3xl font-black tracking-tight">{project.name}</h1>
                  <p className="mt-2 max-w-2xl text-sm text-muted">{project.description || 'Project workspace and resources'}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <span className="btn-ghost cursor-default text-xs"><Clock3 size={14} /> Updated {formatUpdatedAt(project.updated_at)}</span>
                  <button type="button" className="btn-ghost text-xs" onClick={() => void renameProject(project)}>Rename</button>
                  <button type="button" className="btn-ghost text-xs" onClick={() => void archiveProject(project)}>
                    <Archive size={14} /> {project.archived ? 'Restore' : 'Archive'}
                  </button>
                  <button type="button" className="btn-ghost text-xs text-red-500" onClick={() => void removeProject(project)}>
                    <Trash2 size={14} /> Delete
                  </button>
                </div>
              </div>
            ) : (
              <div className="card p-8 text-sm text-muted">
                {loadingProject ? 'Opening project…' : projectLoadError || 'Project could not be opened.'}
              </div>
            )}
          </header>

          {project && (
            <>
              <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="Project sections">
                {projectSections.map(item => {
                  const count = item.id === 'overview'
                    ? undefined
                    : getResourceCount(project, item.id)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectSection(item.id)}
                      className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition ${
                        section === item.id ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-primary'
                      }`}
                    >
                      <item.icon size={16} />
                      {item.label}
                      {count !== undefined && <span className="rounded-full bg-surface px-2 py-0.5 text-[11px]">{count}</span>}
                    </button>
                  )
                })}
              </nav>

              {section === 'overview' && (
                <div className="space-y-5">
                  <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {getProjectResourceCounts(project).map(item => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => selectSection(item.key as ProjectSection)}
                        className="card flex items-center justify-between p-4 text-left transition hover:border-brand/50"
                      >
                        <div>
                          <p className="text-sm font-medium text-muted">{item.label}</p>
                          <p className="mt-1 text-2xl font-black">{item.count}</p>
                        </div>
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
                          <item.icon size={19} />
                        </div>
                      </button>
                    ))}
                  </section>
                  <section className="grid gap-4 lg:grid-cols-2">
                    <div className="card p-5">
                      <div className="flex items-center justify-between">
                        <div><h2 className="font-bold">Project resources</h2><p className="mt-1 text-xs text-muted">Continue where you left off.</p></div>
                        <Sparkles size={18} className="text-brand" />
                      </div>
                      <div className="mt-4 space-y-2">
                        {[
                          ...project.resources.datasets.map(item => ({ title: String(item.name ?? 'Dataset'), section: 'datasets' as ProjectSection, detail: `${Array.isArray(item.columns) ? item.columns.length : 0} columns` })),
                          ...project.resources.saved_queries.map(item => ({ title: String(item.name ?? item.title ?? 'Saved query'), section: 'saved_queries' as ProjectSection, detail: 'SQL query' })),
                          ...project.resources.visualizations.map(item => ({ title: String(item.title ?? 'Visualization'), section: 'visualizations' as ProjectSection, detail: 'Visualization' })),
                          ...project.resources.dashboards.map(item => ({ title: String(item.title ?? 'Dashboard'), section: 'dashboards' as ProjectSection, detail: 'Dashboard' })),
                          ...project.resources.workflows.map(item => ({ title: String(item.name ?? 'Workflow'), section: 'workflows' as ProjectSection, detail: 'Workflow' })),
                          ...project.resources.reports.map(item => ({ title: String(item.title ?? 'Report'), section: 'reports' as ProjectSection, detail: 'Report' })),
                        ].slice(0, 6).map((item, index) => (
                          <button key={`${item.section}-${index}`} type="button" onClick={() => selectSection(item.section)} className="flex w-full items-center justify-between rounded-xl border border-line px-3 py-2.5 text-left hover:bg-surface">
                            <span className="min-w-0"><span className="block truncate text-sm font-semibold">{item.title}</span><span className="text-xs text-muted">{item.detail}</span></span>
                            <ChevronRight size={15} className="shrink-0 text-muted" />
                          </button>
                        ))}
                        {!getProjectResourceCounts(project).some(item => item.count > 0) && (
                          <p className="py-5 text-center text-sm text-muted">Resources added to this project will appear here.</p>
                        )}
                      </div>
                    </div>
                    <div className="card p-5">
                      <h2 className="font-bold">Project details</h2>
                      <dl className="mt-4 space-y-3 text-sm">
                        <div className="flex justify-between gap-4"><dt className="text-muted">Status</dt><dd className="font-semibold">{project.archived ? 'Archived' : 'Active'}</dd></div>
                        <div className="flex justify-between gap-4"><dt className="text-muted">Last updated</dt><dd className="font-semibold">{formatUpdatedAt(project.updated_at)}</dd></div>
                        <div className="flex justify-between gap-4"><dt className="text-muted">Created</dt><dd className="font-semibold">{formatUpdatedAt(project.created_at)}</dd></div>
                      </dl>
                    </div>
                  </section>
                </div>
              )}

              {section === 'datasets' && (
                <section className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div><h2 className="text-xl font-bold">Datasets</h2><p className="mt-1 text-sm text-muted">Data sources associated with this project.</p></div>
                    <button type="button" className="btn-primary" onClick={addActiveDataset} disabled={!activeDataset}><Plus size={15} /> Add active dataset</button>
                  </div>
                  {project.resources.datasets.length ? (
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {project.resources.datasets.map((item, index) => (
                        <article key={String(item.id ?? index)} className="card p-5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3"><Database size={20} className="shrink-0 text-brand" /><div className="min-w-0"><h3 className="truncate font-bold">{String(item.name ?? 'Dataset')}</h3><p className="mt-1 text-xs text-muted">{Array.isArray(item.columns) ? item.columns.length : 0} columns · {Array.isArray(item.rows) ? item.rows.length : datasets.find(source => source.id === item.id)?.rows.length ?? 0} rows</p></div></div>
                            <button type="button" className="text-muted hover:text-red-500" aria-label={`Remove ${String(item.name ?? 'dataset')}`} onClick={() => void removeResource('datasets', String(item.id))}><Trash2 size={15} /></button>
                          </div>
                          {Array.isArray(item.columns) && <p className="mt-4 line-clamp-2 text-xs text-muted">{item.columns.map(String).join(' · ')}</p>}
                        </article>
                      ))}
                    </div>
                  ) : renderResourceEmpty('Datasets', addActiveDataset, 'Add active dataset')}
                </section>
              )}

              {section === 'saved_queries' && (
                <section className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div><h2 className="text-xl font-bold">Saved SQL Queries</h2><p className="mt-1 text-sm text-muted">Reusable SQL saved with this project.</p></div>
                    <button type="button" className="btn-primary" onClick={addSavedQueries}><Plus size={15} /> Add saved queries</button>
                  </div>
                  {project.resources.saved_queries.length ? (
                    <div className="space-y-3">
                      {project.resources.saved_queries.map((query, index) => (
                        <article key={String(query.id ?? index)} className="card p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0"><h3 className="font-bold">{String(query.name ?? query.title ?? 'Untitled query')}</h3><p className="mt-1 text-xs text-muted">{String(query.datasetName ?? query.dataset_name ?? 'Project query')}</p></div>
                            <button type="button" className="text-muted hover:text-red-500" aria-label="Remove saved query" onClick={() => void removeResource('saved_queries', String(query.id))}><Trash2 size={15} /></button>
                          </div>
                          {typeof query.sql === 'string' && <pre className="mt-4 overflow-x-auto rounded-xl bg-slate-950 p-4 text-xs leading-5 text-slate-100">{query.sql}</pre>}
                        </article>
                      ))}
                    </div>
                  ) : renderResourceEmpty('Saved SQL queries', addSavedQueries, 'Add saved queries')}
                </section>
              )}

              {section === 'visualizations' && (
                <section className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div><h2 className="text-xl font-bold">Visualizations</h2><p className="mt-1 text-sm text-muted">Saved charts associated with this project.</p></div>
                    <button type="button" className="btn-primary" onClick={addExistingVisualizations}><Plus size={15} /> Add existing charts</button>
                  </div>
                  {project.resources.visualizations.length ? (
                    <div className="grid gap-4 lg:grid-cols-2">
                      {project.resources.visualizations.map((item, index) => {
                        const chart = charts.find(candidate => candidate.id === item.id) ?? charts.find(candidate => candidate.title === item.title)
                        return (
                          <article key={String(item.id ?? index)} className="card overflow-hidden">
                            <div className="flex items-center justify-between px-5 py-4">
                              <div><h3 className="font-bold">{String(item.title ?? 'Visualization')}</h3><p className="mt-1 text-xs text-muted">{String(item.chartType ?? 'Chart')}</p></div>
                              <button type="button" className="text-muted hover:text-red-500" aria-label="Remove visualization" onClick={() => void removeResource('visualizations', String(item.id))}><Trash2 size={15} /></button>
                            </div>
                            {chart ? <div className="border-t border-line p-4"><ChartRenderer config={chart} dataset={datasets.find(source => source.id === chart.datasetId)} height={250} /></div> : <div className="border-t border-line p-8 text-center text-sm text-muted">Chart resource saved. Open Visualizations to view its source chart.</div>}
                          </article>
                        )
                      })}
                    </div>
                  ) : renderResourceEmpty('Visualizations', addExistingVisualizations, 'Add existing charts')}
                </section>
              )}

              {section === 'dashboards' && renderDashboard()}

              {section === 'workflows' && (
                <section className="space-y-5">
                  <div className="grid gap-4 xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.5fr)]">
                    <form className="card space-y-3 p-5" onSubmit={event => { event.preventDefault(); void saveWorkflow() }}>
                      <div><h2 className="font-bold">Create workflow</h2><p className="mt-1 text-xs text-muted">Connect project resources into a repeatable analysis pipeline.</p></div>
                      <input value={workflowName} onChange={event => setWorkflowName(event.target.value)} className="input" placeholder="Workflow name" />
                      <select value={workflowDatasetId} onChange={event => setWorkflowDatasetId(event.target.value)} className="input" aria-label="Workflow source dataset">
                        {project.resources.datasets.map(item => <option key={String(item.id)} value={String(item.id)}>{String(item.name)}</option>)}
                      </select>
                      <textarea value={workflowSql} onChange={event => setWorkflowSql(event.target.value)} className="input min-h-[110px] font-mono text-xs" aria-label="Workflow SQL" />
                      <button type="submit" className="btn-primary w-full"><Plus size={15} /> Save workflow</button>
                    </form>
                    <div className="space-y-3">
                      <h2 className="font-bold">Project workflows</h2>
                      {project.resources.workflows.length ? project.resources.workflows.map(item => (
                        <article key={String(item.id)} className="card flex flex-wrap items-center justify-between gap-4 p-5">
                          <div><h3 className="font-bold">{String(item.name ?? 'Workflow')}</h3><p className="mt-1 text-xs text-muted">Dataset → Cleaning → SQL → Visualization → Dashboard → Report</p></div>
                          <div className="flex gap-2">
                            <button type="button" className="btn-primary text-xs" onClick={() => void executeWorkflow(String(item.id))}><Workflow size={14} /> Run</button>
                            <button type="button" className="btn-ghost text-xs text-red-500" onClick={() => void removeResource('workflows', String(item.id))}><Trash2 size={14} /> Remove</button>
                          </div>
                        </article>
                      )) : renderResourceEmpty('Workflows')}
                    </div>
                  </div>
                  <div className="card p-5">
                    <div className="flex items-center justify-between">
                      <div><h2 className="font-bold">Execution history</h2><p className="mt-1 text-xs text-muted">Recent runs for this project.</p></div>
                      <button type="button" className="btn-ghost text-xs" onClick={() => void listProjectWorkflowRuns(project.id, ownerToken).then(result => setRuns(result.runs)).catch(error => notify(error instanceof Error ? error.message : 'Could not refresh runs', 'error'))}><RefreshCw size={14} /> Refresh</button>
                    </div>
                    <div className="mt-4 space-y-2">
                      {runs.map(run => (
                        <div key={String(run.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-4 py-3">
                          <div><p className="text-sm font-semibold">{String(run.status)}</p><p className="mt-1 text-xs text-muted">Workflow {String(run.workflow_id)} · {formatUpdatedAt(String(run.started_at ?? ''))}</p></div>
                          {typeof run.error === 'string' && run.error && <p className="text-xs text-red-500">{run.error}</p>}
                        </div>
                      ))}
                      {!runs.length && <p className="py-4 text-center text-sm text-muted">No workflow runs yet.</p>}
                    </div>
                  </div>
                </section>
              )}

              {section === 'reports' && (
                <section className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div><h2 className="text-xl font-bold">Reports</h2><p className="mt-1 text-sm text-muted">Saved reports associated with this project.</p></div>
                    <button type="button" className="btn-primary" onClick={addExistingReports}><Plus size={15} /> Add existing reports</button>
                  </div>
                  {project.resources.reports.length ? (
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {project.resources.reports.map((item, index) => (
                        <article key={String(item.id ?? index)} className="card p-5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-3"><FileText size={19} className="mt-0.5 shrink-0 text-brand" /><div><h3 className="font-bold">{String(item.title ?? item.name ?? 'Untitled report')}</h3><p className="mt-1 text-xs text-muted">{String(item.subtitle ?? `${Array.isArray(item.sections) ? item.sections.length : 0} sections`)}</p></div></div>
                            <button type="button" className="text-muted hover:text-red-500" aria-label="Remove report" onClick={() => void removeResource('reports', String(item.id))}><Trash2 size={15} /></button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : renderResourceEmpty('Reports', addExistingReports, 'Add existing reports')}
                </section>
              )}
            </>
          )}
        </>
      )}

      {createOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={event => { if (event.target === event.currentTarget) setCreateOpen(false) }}>
          <form role="dialog" aria-modal="true" aria-labelledby="create-project-title" onSubmit={event => void create(event)} className="card w-full max-w-lg p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div><p className="text-xs font-bold uppercase tracking-widest text-brand">New project</p><h2 id="create-project-title" className="mt-1 text-xl font-black">Create a project</h2><p className="mt-2 text-sm text-muted">Give this workspace a name and a short description.</p></div>
              <button type="button" className="rounded-lg p-2 text-muted hover:bg-surface" aria-label="Close dialog" onClick={() => setCreateOpen(false)}><X size={18} /></button>
            </div>
            <div className="mt-5 space-y-3">
              <label className="block text-sm font-semibold" htmlFor="create-project-name">Project name</label>
              <input id="create-project-name" autoFocus value={createName} onChange={event => setCreateName(event.target.value)} className="input" placeholder="e.g. Q4 Revenue Analysis" />
              <label className="block text-sm font-semibold" htmlFor="create-project-description">Description <span className="font-normal text-muted">(optional)</span></label>
              <textarea id="create-project-description" value={createDescription} onChange={event => setCreateDescription(event.target.value)} className="input min-h-[90px]" placeholder="What are you analyzing?" />
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary"><Plus size={15} /> Create Project</button>
            </div>
          </form>
        </div>
      )}

      {recoveryOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={event => { if (event.target === event.currentTarget) setRecoveryOpen(false) }}>
          <section role="dialog" aria-modal="true" aria-labelledby="access-recovery-title" className="card w-full max-w-lg p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div><p className="text-xs font-bold uppercase tracking-widest text-brand">Account access</p><h2 id="access-recovery-title" className="mt-1 text-xl font-black">Project access recovery</h2><p className="mt-2 text-sm text-muted">Your project token is stored automatically in this browser. Recovery is only needed when moving to a different browser profile.</p></div>
              <button type="button" className="rounded-lg p-2 text-muted hover:bg-surface" aria-label="Close dialog" onClick={() => setRecoveryOpen(false)}><X size={18} /></button>
            </div>
            {ownerToken && <button type="button" className="btn-ghost mt-5" onClick={() => void copyProjectAccess()}><Copy size={14} /> Copy access token</button>}
            <label htmlFor="project-owner-token" className="mt-5 block text-sm font-semibold">Restore from another browser</label>
            <input id="project-owner-token" type="password" autoComplete="off" value={ownerTokenInput} onChange={event => setOwnerTokenInput(event.target.value)} className="input mt-2" placeholder="Project owner token" />
            {projectLoadError && <p role="alert" className="mt-2 text-sm text-red-500">{projectLoadError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setRecoveryOpen(false)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => void restoreProjectAccess()} disabled={loadingProjects}>{loadingProjects ? 'Checking…' : 'Restore access'}</button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
