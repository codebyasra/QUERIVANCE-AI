import { FormEvent, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, ShieldCheck } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { confirmPasswordReset, requestPasswordReset } from '../../services/api'

export default function SignIn() {
  const { isAuthenticated, authReady, login } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const redirectTo =
    (location.state as { from?: string } | null)?.from || '/app/overview'

  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>('login')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const [resetToken, setResetToken] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [devResetHint, setDevResetHint] = useState('')
  const [err, setErr] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)

  if (authReady && isAuthenticated) {
    return <Navigate to={redirectTo} replace />
  }

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    setInfo('')
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setErr('Enter a valid email address.')
      return
    }
    if (!pw) {
      setErr('Enter your password.')
      return
    }
    setBusy(true)
    try {
      await login(email.trim(), pw)
      navigate(redirectTo, { replace: true })
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not sign in.')
    } finally {
      setBusy(false)
    }
  }

  const submitForgot = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    setInfo('')
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setErr('Enter your registered email address.')
      return
    }
    setBusy(true)
    try {
      const res = await requestPasswordReset(email.trim())
      setInfo(res.message)
      if (res.reset_token) {
        setResetToken(res.reset_token)
        setDevResetHint(res.reset_token)
      } else {
        setDevResetHint('')
      }
      setMode('reset')
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not request password reset.')
    } finally {
      setBusy(false)
    }
  }

  const submitReset = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    setInfo('')
    if (!resetToken.trim()) {
      setErr('Enter the password reset code.')
      return
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setErr('New password must be at least 8 characters and include a letter and a number.')
      return
    }
    if (newPassword !== confirmNewPassword) {
      setErr('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const res = await confirmPasswordReset(email.trim(), resetToken.trim(), newPassword)
      setInfo(res.message)
      setPw('')
      setNewPassword('')
      setConfirmNewPassword('')
      setResetToken('')
      setDevResetHint('')
      setMode('login')
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not reset password.')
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
              <ShieldCheck size={14} /> Private User Workspace
            </span>
            <h2 className="mt-5 text-2xl font-extrabold leading-snug">
              Turn spreadsheets into executive intelligence.
            </h2>
            <p className="mt-3 text-sm text-slate-300">
              Sign in to access your saved datasets, SQL Sandbox sessions, projects, visualizations, and reports.
            </p>
          </div>
          <p className="relative text-xs text-slate-400">
            All user data is isolated per account and secured with salted PBKDF2 password hashing.
          </p>
        </div>

        {/* Form Side */}
        {mode === 'login' && (
          <form onSubmit={submitLogin} noValidate className="p-5 sm:p-8 md:col-span-7">
            <h1 className="text-2xl font-bold">Welcome back</h1>
            <p className="mt-2 text-sm text-muted">
              Sign in to your Queryvance AI account to continue your work.
            </p>

            {info && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                <span>{info}</span>
              </div>
            )}

            <label className="mt-6 block text-sm font-medium">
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

            <div className="mt-4">
              <div className="flex items-center justify-between">
                <label htmlFor="login-password" className="text-sm font-medium">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setErr('')
                    setInfo('')
                    setMode('forgot')
                  }}
                  className="text-xs font-semibold text-brand hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative mt-1">
                <input
                  id="login-password"
                  className="input pr-10"
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={pw}
                  onChange={e => setPw(e.target.value)}
                  placeholder="Enter your password"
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
            </div>

            {err && (
              <p className="mt-3 text-sm text-rose-600 dark:text-rose-400" role="alert">
                {err}
              </p>
            )}

            <button type="submit" className="btn-primary mt-6 w-full" disabled={busy}>
              {busy && <Loader2 className="animate-spin" size={18} />}
              Log In
            </button>

            <p className="mt-5 text-center text-sm text-muted">
              Don&apos;t have an account?{' '}
              <Link to="/signup" className="font-semibold text-brand hover:underline">
                Sign Up
              </Link>
            </p>
          </form>
        )}

        {mode === 'forgot' && (
          <form onSubmit={submitForgot} noValidate className="p-5 sm:p-8 md:col-span-7">
            <button
              type="button"
              onClick={() => {
                setErr('')
                setInfo('')
                setMode('login')
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
            >
              <ArrowLeft size={14} /> Back to Log In
            </button>
            <h1 className="mt-4 flex items-center gap-2 text-2xl font-bold">
              <KeyRound size={20} className="text-brand" /> Forgot Password
            </h1>
            <p className="mt-2 text-sm text-muted">
              Enter your account email to generate a time-limited password reset code.
            </p>

            <label className="mt-6 block text-sm font-medium">
              Email address
              <input
                className="input mt-1"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@company.com"
              />
            </label>

            {err && (
              <p className="mt-3 text-sm text-rose-600 dark:text-rose-400" role="alert">
                {err}
              </p>
            )}

            <button type="submit" className="btn-primary mt-6 w-full" disabled={busy}>
              {busy && <Loader2 className="animate-spin" size={18} />}
              Request Reset Code
            </button>
          </form>
        )}

        {mode === 'reset' && (
          <form onSubmit={submitReset} noValidate className="p-5 sm:p-8 md:col-span-7">
            <button
              type="button"
              onClick={() => {
                setErr('')
                setInfo('')
                setMode('login')
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
            >
              <ArrowLeft size={14} /> Back to Log In
            </button>
            <h1 className="mt-4 text-2xl font-bold">Reset Password</h1>
            <p className="mt-1 text-sm text-muted">{info}</p>

            {devResetHint && (
              <div className="mt-3 rounded-xl border border-brand/30 bg-indigo-500/10 p-3 text-xs">
                <p className="font-semibold text-brand">Development Reset Code:</p>
                <code className="mt-1 block break-all font-mono text-ink">{devResetHint}</code>
              </div>
            )}

            <label className="mt-4 block text-sm font-medium">
              Reset Code
              <input
                className="input mt-1 font-mono text-xs"
                type="text"
                value={resetToken}
                onChange={e => setResetToken(e.target.value)}
                placeholder="Paste reset code"
              />
            </label>

            <label className="mt-3 block text-sm font-medium">
              New Password
              <input
                className="input mt-1"
                type="password"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="8+ chars, letter & number"
              />
            </label>

            <label className="mt-3 block text-sm font-medium">
              Confirm New Password
              <input
                className="input mt-1"
                type="password"
                value={confirmNewPassword}
                onChange={e => setConfirmNewPassword(e.target.value)}
                placeholder="Re-enter new password"
              />
            </label>

            {err && (
              <p className="mt-3 text-sm text-rose-600 dark:text-rose-400" role="alert">
                {err}
              </p>
            )}

            <button type="submit" className="btn-primary mt-6 w-full" disabled={busy}>
              {busy && <Loader2 className="animate-spin" size={18} />}
              Update Password
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
