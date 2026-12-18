import { Moon, Sun, LucideIcon, X, CheckCircle2, Info, AlertCircle } from 'lucide-react'
import { useTheme } from '../../context/ThemeContext'
import { DEMO_MODE } from '../../config/app'
import { ToastItem } from '../../types/workspace'

export const DemoBadge = ({ label = 'Demo data' }: { label?: string }) =>
  DEMO_MODE ? (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
      <span className="h-1.5 w-1.5 rounded-full bg-cyan-500" />
      {label}
    </span>
  ) : null

export function ThemeToggle() {
  const { theme, toggle } = useTheme()
  return (
    <button
      onClick={toggle}
      aria-label="Toggle theme"
      title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
      className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-brand hover:bg-elev hover:text-ink"
    >
      {theme === 'light' ? <Moon size={17} /> : <Sun size={17} className="text-amber-400" />}
    </button>
  )
}

export const Logo = () => (
  <span className="inline-flex items-center gap-2.5 text-lg font-extrabold tracking-tight">
    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-xs font-extrabold text-white shadow-sm">
      Q
    </span>
    <span>
      Queryvance<span className="bg-gradient-to-r from-indigo-600 to-cyan-500 bg-clip-text text-transparent dark:from-indigo-400 dark:to-cyan-300"> AI</span>
    </span>
  </span>
)

export function Placeholder({
  title,
  text,
  icon: Icon,
}: {
  title: string
  text: string
  icon: LucideIcon
}) {
  return (
    <div className="card p-10 text-center">
      <Icon className="mx-auto mb-4 text-brand" size={36} />
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-muted">{text}</p>
    </div>
  )
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[]
  onDismiss: (id: string) => void
}) {
  if (!toasts.length) return null
  return (
    <div className="no-print fixed bottom-20 left-4 right-4 z-50 flex flex-col gap-2 md:bottom-5 md:left-auto md:right-5 md:max-w-sm" aria-live="polite">
      {toasts.map(t => {
        const Icon =
          t.tone === 'success' ? CheckCircle2 : t.tone === 'error' ? AlertCircle : Info
        const iconColor =
          t.tone === 'success'
            ? 'text-emerald-600 dark:text-emerald-400'
            : t.tone === 'error'
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-brand'
        return (
          <div
            key={t.id}
            className="card flex items-center gap-3 px-4 py-3 text-sm shadow-lg"
          >
            <Icon size={18} className={`shrink-0 ${iconColor}`} />
            <span className="flex-1 font-medium">{t.message}</span>
            <button
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="rounded-lg p-1 text-muted hover:bg-elev hover:text-ink"
            >
              <X size={14} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
