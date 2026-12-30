import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, LogOut, RefreshCw, RotateCcw, Server, SunMoon, User } from 'lucide-react'
import { DemoBadge } from '../../components/common/ui'
import { API_BASE_URL, DEMO_MODE, IS_BACKEND_CONNECTED } from '../../config/app'
import { useAuth } from '../../context/AuthContext'
import { useTheme } from '../../context/ThemeContext'
import { useWorkspace } from '../../context/WorkspaceContext'
import { apiClient, HealthStatus } from '../../services/api/client'
import { triggerDownload } from '../../services/data-processing/parse'
import { ChartType } from '../../types/workspace'

export default function Settings() {
  const { theme, setTheme } = useTheme()
  const { user, updateAccount, logout } = useAuth()
  const navigate = useNavigate()
  const {
    profile,
    updateProfile,
    datasets,
    charts,
    documents,
    reports,
    resetDemoWorkspace,
  } = useWorkspace()

  const [name, setName] = useState(profile.name)
  const [role, setRole] = useState(profile.role)
  const [workspaceName, setWorkspaceName] = useState(profile.workspaceName)
  const [health, setHealth] = useState<HealthStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [savingAccount, setSavingAccount] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [accountMessage, setAccountMessage] = useState('')
  const [accountError, setAccountError] = useState('')

  const saveAccount = async (e: FormEvent) => {
    e.preventDefault()
    setSavingAccount(true)
    setAccountError('')
    setAccountMessage('')
    try {
      const next = {
        full_name: name.trim(),
        role: role.trim(),
        workspace_name: workspaceName.trim(),
      }
      const saved = await updateAccount(next)
      updateProfile({
        name: saved.full_name,
        email: saved.email,
        role: saved.role,
        workspaceName: saved.workspace_name,
      })
      setAccountMessage('Account profile saved.')
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : 'Could not save account profile.')
    } finally {
      setSavingAccount(false)
    }
  }

  const testBackend = async () => {
    setChecking(true)
    try {
      setHealth(await apiClient.checkHealth())
    } finally {
      setChecking(false)
    }
  }

  const confirmLogout = async () => {
    if (!window.confirm('Log out of Queryvance AI? Your saved workspace data will remain in your account.')) {
      return
    }
    setLoggingOut(true)
    try {
      await logout()
      navigate('/signin', { replace: true })
    } finally {
      setLoggingOut(false)
    }
  }

  const exportBackup = () => {
    triggerDownload(
      'queryvance_workspace_backup.json',
      JSON.stringify({ profile, datasets, charts, documents, reports }, null, 2),
      'application/json'
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="mt-1 text-sm text-muted">
          Manage your workspace profile, appearance, notifications, backend connectivity, and local data.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Profile */}
        <form onSubmit={saveAccount} className="card min-w-0 space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-2 font-bold">
            <User size={18} className="text-brand" />
            <span>Profile & Workspace</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-muted">Display Name</label>
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                className="input mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Role</label>
              <input
                value={role}
                onChange={e => setRole(e.target.value)}
                className="input mt-1"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-muted">Email</label>
            <input
              type="email"
              value={user?.email ?? profile.email}
              className="input mt-1"
              readOnly
            />
            <p className="mt-1 text-xs text-muted">Your account email is used to identify this private workspace.</p>
          </div>

          <div>
            <label className="text-xs font-semibold text-muted">Workspace Name</label>
            <input
              value={workspaceName}
              onChange={e => setWorkspaceName(e.target.value)}
              className="input mt-1"
            />
          </div>

          {(accountError || accountMessage) && (
            <p
              className={`text-sm ${accountError ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-300'}`}
              role={accountError ? 'alert' : 'status'}
            >
              {accountError || accountMessage}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={savingAccount}>
              {savingAccount ? 'Saving…' : 'Save Profile'}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => void confirmLogout()}
              disabled={loggingOut}
            >
              <LogOut size={15} /> {loggingOut ? 'Logging out…' : 'Log out'}
            </button>
          </div>
        </form>

        {/* Interface & Notifications */}
        <div className="card min-w-0 space-y-5 p-4 sm:p-5">
          <div className="flex items-center gap-2 font-bold">
            <SunMoon size={18} className="text-brand" />
            <span>Interface & Alerts</span>
          </div>

          <div className="flex flex-col items-start justify-between gap-2 rounded-xl border border-line p-3 sm:flex-row sm:items-center">
            <div>
              <p className="text-sm font-semibold">Color Theme</p>
              <p className="text-xs text-muted">Active appearance: {theme === 'dark' ? 'Dark' : 'Light'} mode</p>
            </div>
            <div className="grid w-full grid-cols-2 gap-1.5 rounded-xl border border-line bg-elev p-1 sm:w-auto">
              {(['light', 'dark'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setTheme(mode)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                    theme === mode
                      ? 'bg-gradient-to-r from-indigo-600 to-cyan-500 text-white shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-line p-3">
            <div>
              <p className="text-sm font-semibold">Compact Layout Density</p>
              <p className="text-xs text-muted">Reduces outer spacing inside dashboard views</p>
            </div>
            <input
              type="checkbox"
              checked={profile.compactDensity}
              onChange={e => updateProfile({ compactDensity: e.target.checked })}
              aria-label="Compact layout density"
            />
          </div>

          <div className="flex flex-col items-start justify-between gap-2 rounded-lg border border-line p-3 sm:flex-row sm:items-center">
            <div>
              <p className="text-sm font-semibold">Default Chart Type</p>
              <p className="text-xs text-muted">Initial type when opening Visualizations</p>
            </div>
            <select
              value={profile.defaultChartType}
              onChange={e => updateProfile({ defaultChartType: e.target.value as ChartType })}
              className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold sm:w-auto"
            >
              <option value="bar">Bar</option>
              <option value="line">Line</option>
              <option value="area">Area</option>
              <option value="pie">Pie</option>
              <option value="donut">Donut</option>
              <option value="scatter">Scatter</option>
            </select>
          </div>

          <div className="space-y-2 border-t border-line pt-3 text-sm">
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Notifications</p>
            {(
              [
                ['anomalyAlerts', 'Flag high-severity anomalies automatically'],
                ['reportReady', 'Notify when report exports complete'],
                ['weeklyDigest', 'Weekly executive workspace digest'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center justify-between py-1">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={profile.notifications[key]}
                  onChange={e =>
                    updateProfile({
                      notifications: {
                        ...profile.notifications,
                        [key]: e.target.checked,
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
        </div>

        {/* Backend Status */}
        <div className="card min-w-0 space-y-4 p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold">
              <Server size={18} className="text-brand" />
              <span>Backend API Connection</span>
            </div>
            <DemoBadge label={DEMO_MODE ? 'Demo mode active' : 'Live mode'} />
          </div>

          <div className="rounded-lg border border-line bg-bg p-3 text-xs space-y-1">
            <p>
              <span className="text-muted">Configured URL:</span>{' '}
              <code className="font-semibold text-brand">{API_BASE_URL}</code>
            </p>
            <p>
              <span className="text-muted">IS_BACKEND_CONNECTED:</span>{' '}
              <span className="font-semibold">{String(IS_BACKEND_CONNECTED)}</span>
            </p>
          </div>

          {health && (
            <div
              className={`rounded-lg p-3 text-xs font-medium ${
                health.connected
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-elev text-muted'
              }`}
            >
              {health.message}
            </div>
          )}

          <button onClick={testBackend} disabled={checking} className="btn-ghost">
            <RefreshCw size={15} className={checking ? 'animate-spin' : ''} />
            {checking ? 'Checking /health…' : 'Test FastAPI Connection'}
          </button>
        </div>

        {/* Local Storage & Backup */}
        <div className="card min-w-0 space-y-4 p-4 sm:p-5">
          <p className="font-bold">Workspace Data & Backup</p>
          <p className="text-sm text-muted">
            Currently storing {datasets.length} dataset(s), {charts.length} chart(s),{' '}
            {documents.length} document(s), and {reports.length} report(s) in browser storage.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button onClick={exportBackup} className="btn-ghost w-full sm:w-auto">
              <Download size={15} /> Export Workspace JSON
            </button>
            <button onClick={resetDemoWorkspace} className="btn-ghost w-full text-red-600 dark:text-red-400 sm:w-auto">
              <RotateCcw size={15} /> Reset Demo Workspace
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
