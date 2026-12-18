import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react'
import { DemoBadge } from '../../components/common/ui'
import { useWorkspace } from '../../context/WorkspaceContext'

export default function SignIn() {
  const { profile, updateProfile } = useWorkspace()
  const [name, setName] = useState(profile.name)
  const [email, setEmail] = useState(profile.email)
  const [pw, setPw] = useState('demo1234')
  const [show, setShow] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const go = useNavigate()

  const enterDemo = (displayName: string, mail: string) => {
    setBusy(true)
    updateProfile({
      name: displayName.trim() || 'Demo User',
      email: mail.trim() || 'analyst@queryvance.ai',
    })
    setTimeout(() => go('/app/overview'), 450)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email)) return setErr('Enter a valid email address.')
    if (pw.length < 6) return setErr('Password must be at least 6 characters.')
    setErr('')
    enterDemo(name, email)
  }

  return (
    <div className="flex min-h-[82vh] items-center justify-center px-4 py-10 sm:px-5 sm:py-14">
      <div className="card grid w-full max-w-4xl overflow-hidden shadow-2xl md:grid-cols-12">
        {/* Visual Side */}
        <div className="relative hidden flex-col justify-between bg-slate-950 p-8 text-white md:col-span-5 md:flex">
          <img
            src="/images/hero-analytics.jpg"
            alt=""
            className="absolute inset-0 h-full w-full object-cover opacity-35"
          />
          <div className="relative">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-cyan-300 backdrop-blur">
              <ShieldCheck size={14} /> Browser-First Workspace
            </span>
            <h2 className="mt-5 text-2xl font-extrabold leading-snug">
              Turn spreadsheets into executive intelligence.
            </h2>
            <p className="mt-3 text-sm text-slate-300">
              Explore preloaded datasets, drag-and-resize dashboards, anomaly insights, and PDF reports.
            </p>
          </div>
          <p className="relative text-xs text-slate-400">
            Demo sign-in does not transmit or store passwords.
          </p>
        </div>

        {/* Form Side */}
        <form onSubmit={submit} noValidate className="p-5 sm:p-8 md:col-span-7">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold">Sign in</h1>
            <DemoBadge label="Demo sign-in" />
          </div>
          <p className="mt-2 text-sm text-muted">
            Enter any valid email and 6+ character password, or use one-click demo access.
          </p>

          <label className="mt-6 block text-sm font-medium">
            Display name
            <input
              className="input mt-1"
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Alex Rivera"
            />
          </label>

          <label className="mt-4 block text-sm font-medium">
            Email
            <input
              className="input mt-1"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>

          <label className="mt-4 block text-sm font-medium">
            Password
            <div className="relative mt-1">
              <input
                className="input pr-10"
                type={show ? 'text' : 'password'}
                value={pw}
                onChange={e => setPw(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setShow(!show)}
                className="absolute right-3 top-2.5 text-muted hover:text-ink"
                aria-label="Toggle password"
              >
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>

          {err && (
            <p className="mt-3 text-sm text-rose-600 dark:text-rose-400" role="alert">
              {err}
            </p>
          )}

          <button className="btn-primary mt-6 w-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" size={18} />}
            Sign in to workspace
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => enterDemo('Demo Analyst', 'analyst@queryvance.ai')}
            className="btn-soft mt-2.5 w-full"
          >
            One-click Demo Access <ArrowRight size={15} />
          </button>

          <div className="mt-4 flex flex-col gap-1 text-xs text-muted sm:flex-row sm:justify-between">
            <span>Password reset requires backend</span>
            <span>Account registration requires backend</span>
          </div>
        </form>
      </div>
    </div>
  )
}
