import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  Code2,
  Database,
  ExternalLink,
  FileBarChart,
  FileText,
  Grid3x3,
  FolderKanban,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Menu,
  PanelLeft,
  Search,
  Settings,
  X,
} from 'lucide-react'
import { DemoBadge, Logo, ThemeToggle, ToastContainer } from '../components/common/ui'
import { HelpAssistant } from '../components/common/HelpAssistant'
import { DEMO_MODE } from '../config/app'
import { useAuth } from '../context/AuthContext'
import { useWorkspace } from '../context/WorkspaceContext'

const appNav = [
  ['overview', 'Overview', LayoutDashboard],
  ['workspace', 'Dashboard Workspace', Grid3x3],
  ['datasets', 'My Datasets', Database],
  ['projects', 'Project Workspace', FolderKanban],
  ['sql', 'SQL Workspace', Code2],
  ['documents', 'Document Library', FileText],
  ['visualizations', 'Visualizations', BarChart3],
  ['insights', 'AI Insights', Lightbulb],
  ['reports', 'Reports', FileBarChart],
  ['settings', 'Settings', Settings],
] as const

const mobileTabs = [
  ['overview', 'Overview', LayoutDashboard],
  ['workspace', 'Grid', Grid3x3],
  ['datasets', 'Datasets', Database],
  ['sql', 'SQL', Code2],
  ['insights', 'Insights', Lightbulb],
  ['reports', 'Reports', FileBarChart],
] as const

export default function DashboardLayout() {
  const [col, setCol] = useState(false)
  const [mob, setMob] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  const { user, logout } = useAuth()

  const {
    datasets,
    activeDataset,
    setActiveDatasetId,
    charts,
    documents,
    insights,
    profile,
    toasts,
    dismissToast,
  } = useWorkspace()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdOpen(o => !o)
        setQuery('')
      } else if (e.key === 'Escape') {
        setCmdOpen(false)
        setMob(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const quickItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const items = [
      ...appNav.map(([p, label]) => ({
        id: `nav-${p}`,
        kind: 'Page',
        label,
        sub: `/app/${p}`,
        action: () => navigate(`/app/${p}`),
      })),
      ...datasets.map(d => ({
        id: `ds-${d.id}`,
        kind: 'Dataset',
        label: d.name,
        sub: `${d.rows.length} rows × ${d.columns.length} columns`,
        action: () => {
          setActiveDatasetId(d.id)
          navigate('/app/datasets')
        },
      })),
      ...charts.map(c => ({
        id: `ch-${c.id}`,
        kind: 'Chart',
        label: c.title,
        sub: `${c.chartType.toUpperCase()} (${c.xKey} vs ${c.yKey})`,
        action: () => navigate('/app/visualizations'),
      })),
      ...documents.map(doc => ({
        id: `doc-${doc.id}`,
        kind: 'Document',
        label: doc.name,
        sub: `${doc.chunks.length} indexed chunks`,
        action: () => navigate('/app/documents'),
      })),
    ]
    if (!q) return items.slice(0, 10)
    return items.filter(
      it => it.label.toLowerCase().includes(q) || it.sub.toLowerCase().includes(q) || it.kind.toLowerCase().includes(q)
    )
  }, [query, datasets, charts, documents, navigate, setActiveDatasetId])

  const initials =
    profile.name
      .split(' ')
      .map(w => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'DU'

  return (
    <div className="flex min-h-screen overflow-x-hidden">
      {mob && (
        <div
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-xs lg:hidden"
          onClick={() => setMob(false)}
        />
      )}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-line bg-surface transition-all lg:sticky lg:top-0 lg:h-screen ${
          col ? 'lg:w-[74px]' : 'lg:w-64'
        } ${mob ? 'translate-x-0 shadow-2xl' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="flex items-center justify-between px-4 py-4">
          <Link to="/" onClick={() => setMob(false)} className="flex items-center">
            {col ? (
              <>
                <span className="hidden h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 font-extrabold text-white shadow-sm lg:flex">
                  Q
                </span>
                <span className="lg:hidden">
                  <Logo />
                </span>
              </>
            ) : (
              <Logo />
            )}
          </Link>
          <button
            onClick={() => setMob(false)}
            aria-label="Close navigation"
            className="rounded-xl p-1.5 text-muted hover:bg-elev hover:text-ink lg:hidden"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3">
          {appNav.map(([p, l, I]) => {
            const badge =
              p === 'datasets'
                ? datasets.length
                : p === 'insights'
                  ? insights.length
                  : p === 'documents'
                    ? documents.length
                    : null
            return (
              <NavLink
                key={p}
                to={`/app/${p}`}
                onClick={() => setMob(false)}
                title={l}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                    isActive
                      ? 'bg-gradient-to-r from-indigo-600 to-cyan-600 text-white shadow-sm dark:from-indigo-500 dark:to-cyan-500 dark:text-slate-950'
                      : 'text-muted hover:bg-elev hover:text-ink'
                  }`
                }
              >
                <I size={18} className="shrink-0" />
                <span className={`flex-1 truncate ${col ? 'lg:hidden' : ''}`}>{l}</span>
                {badge !== null && (
                  <span
                    className={`rounded-full bg-black/10 px-2 py-0.5 text-[11px] font-bold dark:bg-white/15 ${
                      col ? 'lg:hidden' : ''
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </NavLink>
            )
          })}
        </nav>

        <div className="border-t border-line p-3">
          <Link
            to="/"
            onClick={() => setMob(false)}
            className={`mb-2 flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-muted transition hover:bg-elev hover:text-ink ${
              col ? 'lg:hidden' : ''
            }`}
          >
            <span>Back to public site</span>
            <ExternalLink size={13} />
          </Link>
          <div className="flex items-center gap-3 rounded-xl p-1.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-cyan-500 text-xs font-extrabold text-white">
              {initials}
            </div>
            <div className={`min-w-0 flex-1 text-sm ${col ? 'lg:hidden' : ''}`}>
              <p className="truncate font-semibold">{user?.full_name ?? profile.name}</p>
              <p className="truncate text-xs text-muted">{user?.email ?? profile.workspaceName}</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                if (!window.confirm('Log out of Queryvance AI? Your saved workspace data will remain in your account.')) return
                await logout()
                navigate('/signin', { replace: true })
              }}
              title="Log out"
              aria-label="Log out"
              className={`rounded-lg p-1.5 text-muted hover:bg-elev hover:text-rose-600 ${col ? 'lg:hidden' : ''}`}
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-line bg-bg/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
          <button
            className="rounded-xl border border-line bg-surface p-2 hover:bg-elev lg:hidden"
            onClick={() => setMob(true)}
            aria-label="Open menu"
          >
            <Menu size={18} />
          </button>
          <button
            className="hidden rounded-xl p-2 text-muted hover:bg-elev hover:text-ink lg:block"
            onClick={() => setCol(!col)}
            aria-label="Collapse sidebar"
          >
            <PanelLeft size={20} />
          </button>

          <button
            onClick={() => {
              setCmdOpen(true)
              setQuery('')
            }}
            aria-label="Quick search"
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2 text-xs text-muted transition hover:border-brand hover:text-ink sm:px-3 sm:py-1.5"
          >
            <Search size={14} />
            <span className="hidden sm:inline">Quick search…</span>
            <kbd className="hidden rounded-md bg-elev px-1.5 py-0.5 text-[10px] font-semibold sm:inline">
              Ctrl K
            </kbd>
          </button>

          <div className="flex-1" />

          {activeDataset && (
            <div className="flex items-center gap-1.5 text-xs">
              <span className="hidden text-muted md:inline">Active dataset:</span>
              <select
                aria-label="Active dataset"
                value={activeDataset.id}
                onChange={e => setActiveDatasetId(e.target.value)}
                className="max-w-[135px] truncate rounded-xl border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold outline-none focus:border-brand sm:max-w-[210px]"
              >
                {datasets.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <span className="hidden sm:inline-flex">
            <DemoBadge label={DEMO_MODE ? 'Demo mode' : 'Live mode'} />
          </span>
          <ThemeToggle />
        </header>

        <main
          className={`mx-auto max-w-7xl pb-24 md:pb-6 ${
            profile.compactDensity ? 'p-3 sm:p-4' : 'p-3.5 sm:p-6'
          }`}
        >
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Quick Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-surface/95 px-1 py-1.5 backdrop-blur md:hidden"
      >
        {mobileTabs.map(([p, label, Icon]) => (
          <NavLink
            key={p}
            to={`/app/${p}`}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition ${
                isActive ? 'text-brand' : 'text-muted hover:text-ink'
              }`
            }
          >
            <Icon size={18} />
            <span className="truncate">{label}</span>
          </NavLink>
        ))}
      </nav>

      {cmdOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-3 pt-16 sm:p-4 sm:pt-20"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="card w-full max-w-lg overflow-hidden shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <Search size={16} className="text-muted" />
              <input
                autoFocus
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search pages, datasets, charts, documents…"
                className="w-full bg-transparent text-sm outline-none"
              />
              <button
                onClick={() => setCmdOpen(false)}
                aria-label="Close search"
                className="rounded-lg p-1 text-muted hover:bg-elev"
              >
                <X size={16} />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {quickItems.length ? (
                quickItems.map(item => (
                  <button
                    key={item.id}
                    onClick={() => {
                      item.action()
                      setCmdOpen(false)
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition hover:bg-elev"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{item.label}</p>
                      <p className="truncate text-xs text-muted">{item.sub}</p>
                    </div>
                    <span className="ml-3 shrink-0 rounded-full bg-elev px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                      {item.kind}
                    </span>
                  </button>
                ))
              ) : (
                <p className="p-6 text-center text-sm text-muted">No matching workspace items.</p>
              )}
            </div>
          </div>
        </div>
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <HelpAssistant />
    </div>
  )
}
