import { FormEvent, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { Check, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'

export default function SignUp() {
  const { isAuthenticated, authReady, register } = useAuth()
  const navigate = useNavigate()

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  if (authReady && isAuthenticated) {
    return <Navigate to="/app/overview" replace />
  }

  const hasLength = pw.length >= 8
  const hasLetter = /[A-Za-z]/.test(pw)
  const hasNumber = /\d/.test(pw)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')

    if (fullName.trim().length < 2) {
      setErr('Full name must be at least 2 characters.')
      return
    }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setErr('Enter a valid email address.')
      return
    }
    if (!hasLength || !hasLetter || !hasNumber) {
      setErr('Password must be at least 8 characters and include at least one letter and one number.')
      return
    }
    if (pw !== confirmPw) {
      setErr('Password and confirmation password do not match.')
      return
    }

    setBusy(true)
    try {
      await register(fullName.trim(), email.trim(), pw)
      navigate('/app/overview', { replace: true })
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not create account.')
    } finally {
      setBusy(false)
    }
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
              <ShieldCheck size={14} /> Private Analytics Workspace
            </span>
            <h2 className="mt-5 text-2xl font-extrabold leading-snug">
              Create your Queryvance AI account.
            </h2>
            <p className="mt-3 text-sm text-slate-300">
              Every account gets an isolated workspace for uploaded datasets, SQL sandbox sessions, projects, dashboards, and reports.
            </p>
          </div>
          <p className="relative text-xs text-slate-400">
            Your datasets and projects are private to your account.
          </p>
        </div>

        {/* Form Side */}
        <form onSubmit={submit} noValidate className="p-5 sm:p-8 md:col-span-7">
          <h1 className="text-2xl font-bold">Create Account</h1>
          <p className="mt-2 text-sm text-muted">
            Start analyzing datasets, running DuckDB SQL, and building executive reports.
          </p>

          <label className="mt-5 block text-sm font-medium">
            Full name
            <input
              className="input mt-1"
              type="text"
              autoComplete="name"
              value={fullName}
              onChange={e => setFullName(e.target.value)}
              placeholder="Alex Rivera"
            />
          </label>

          <label className="mt-4 block text-sm font-medium">
            Email address
            <input
              className="input mt-1"
              type="email"
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          </label>

          <label className="mt-4 block text-sm font-medium">
            Password
            <div className="relative mt-1">
              <input
                className="input pr-10"
                type={showPw ? 'text' : 'password'}
                autoComplete="new-password"
                value={pw}
                onChange={e => setPw(e.target.value)}
                placeholder="At least 8 characters"
              />
              <button
                type="button"
                onClick={() => setShowPw(!showPw)}
                className="absolute right-3 top-2.5 text-muted hover:text-ink"
                aria-label="Toggle password"
              >
                {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>

          <div className="mt-2 flex flex-wrap gap-3 text-[11px]">
            <span className={`inline-flex items-center gap-1 ${hasLength ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted'}`}>
              <Check size={12} /> 8+ characters
            </span>
            <span className={`inline-flex items-center gap-1 ${hasLetter ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted'}`}>
              <Check size={12} /> Contains a letter
            </span>
            <span className={`inline-flex items-center gap-1 ${hasNumber ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted'}`}>
              <Check size={12} /> Contains a number
            </span>
          </div>

          <label className="mt-4 block text-sm font-medium">
            Confirm password
            <input
              className="input mt-1"
              type={showPw ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirmPw}
              onChange={e => setConfirmPw(e.target.value)}
              placeholder="Re-enter your password"
            />
          </label>

          {err && (
            <p className="mt-3 text-sm text-rose-600 dark:text-rose-400" role="alert">
              {err}
            </p>
          )}

          <button type="submit" className="btn-primary mt-6 w-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" size={18} />}
            Create Account
          </button>

          <p className="mt-5 text-center text-sm text-muted">
            Already have an account?{' '}
            <Link to="/signin" className="font-semibold text-brand hover:underline">
              Log In
            </Link>
          </p>
        </form>
      </div>
    </div>
  )
}
