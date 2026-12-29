import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { ArrowRight, Menu, X } from 'lucide-react'
import { Logo, ThemeToggle } from '../components/common/ui'
import { HelpAssistant } from '../components/common/HelpAssistant'
import { useAuth } from '../context/AuthContext'

const links = [
  ['/', 'Home'],
  ['/features', 'Features'],
  ['/solutions', 'Solutions'],
  ['/signin', 'Sign In'],
]

export default function PublicLayout() {
  const [m, setM] = useState(false)
  const { isAuthenticated } = useAuth()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setM(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 backdrop-blur">
        <div className="relative mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-5">
          <Link to="/" onClick={() => setM(false)}>
            <Logo />
          </Link>
          <nav
            className={`${
              m ? 'flex' : 'hidden'
            } absolute left-0 top-full z-40 w-full flex-col gap-1 border-b border-line bg-surface p-4 shadow-lg md:static md:flex md:w-auto md:flex-row md:items-center md:border-0 md:bg-transparent md:p-0 md:shadow-none`}
          >
            {links.map(([to, l]) => (
              <NavLink
                key={to}
                to={to}
                end
                onClick={() => setM(false)}
                className={({ isActive }) =>
                  `rounded-xl px-3.5 py-2.5 text-sm font-medium transition md:py-2 ${
                    isActive
                      ? 'bg-indigo-50 font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                      : 'text-muted hover:text-ink'
                  }`
                }
              >
                {l}
              </NavLink>
            ))}
            {isAuthenticated ? (
              <Link
                to="/app/overview"
                onClick={() => setM(false)}
                className="btn-primary mt-2 w-full sm:hidden"
              >
                Open App <ArrowRight size={15} />
              </Link>
            ) : (
              <Link
                to="/signup"
                onClick={() => setM(false)}
                className="btn-primary mt-2 w-full sm:hidden"
              >
                Get Started <ArrowRight size={15} />
              </Link>
            )}
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {isAuthenticated ? (
              <Link to="/app/overview" className="btn-primary hidden sm:inline-flex">
                Open App <ArrowRight size={15} />
              </Link>
            ) : (
              <Link to="/signup" className="btn-primary hidden sm:inline-flex">
                Get Started <ArrowRight size={15} />
              </Link>
            )}
            <button
              className="rounded-xl border border-line bg-surface p-2 hover:bg-elev md:hidden"
              onClick={() => setM(!m)}
              aria-label="Menu"
              aria-expanded={m}
            >
              {m ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-slate-900 text-slate-100 dark:bg-[#050810]">
        <div className="mx-auto grid max-w-7xl gap-8 px-5 py-10 sm:grid-cols-3 sm:py-12">
          <div>
            <p className="text-lg font-extrabold">
              Queryvance<span className="text-cyan-400"> AI</span>
            </p>
            <p className="mt-1 text-sm text-indigo-300">Beyond Data. Toward Intelligence.</p>
            <p className="mt-3 max-w-xs text-xs text-slate-400">
              Browser-first analytics, interactive dashboards, statistical insights, and executive reports.
            </p>
          </div>
          <div>
            <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
              Platform
            </p>
            <div className="grid grid-cols-2 gap-1.5 text-sm text-slate-300 sm:grid-cols-1">
              {links.map(([to, l]) => (
                <Link key={to} to={to} className="hover:text-cyan-300">
                  {l}
                </Link>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
              Workspace Modules
            </p>
            <div className="grid grid-cols-2 gap-1.5 text-sm text-slate-300">
              <Link to="/app/datasets" className="hover:text-cyan-300">
                My Datasets
              </Link>
              <Link to="/app/workspace" className="hover:text-cyan-300">
                Workspace
              </Link>
              <Link to="/app/visualizations" className="hover:text-cyan-300">
                Visualizations
              </Link>
              <Link to="/app/documents" className="hover:text-cyan-300">
                Documents
              </Link>
              <Link to="/app/insights" className="hover:text-cyan-300">
                AI Insights
              </Link>
              <Link to="/app/reports" className="hover:text-cyan-300">
                Reports
              </Link>
            </div>
          </div>
        </div>
        <p className="border-t border-white/10 px-4 py-4 text-center text-xs text-slate-400">
          © 2026 Queryvance AI. All rights reserved.
        </p>
      </footer>
      <HelpAssistant />
    </div>
  )
}
