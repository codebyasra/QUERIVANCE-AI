import { FormEvent, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react'
import { Logo } from '../../components/common/ui'
import { useAuth } from '../../context/AuthContext'
import {
  confirmPasswordReset,
  requestPasswordReset,
} from '../../services/api'

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset'

function modeForPath(pathname: string): AuthMode {
  if (pathname === '/signup') return 'signup'
  if (pathname === '/forgot-password') return 'forgot'
  if (pathname === '/reset-password') return 'reset'
  return 'signin'
}

function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

function validPassword(value: string): boolean {
  return value.length >= 8 && value.length <= 128 && /[A-Za-z]/.test(value) && /\d/.test(value)
}

export default function SignIn() {
  const location = useLocation()
  const navigate = useNavigate()
  const { login, register, isAuthenticated } = useAuth()
  const [mode, setMode] = useState<AuthMode>(() => modeForPath(location.pathname))
  const query = new URLSearchParams(location.search)
  const [name, setName] = useState('')
  const [email, setEmail] = useState(query.get('email') ?? '')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [resetToken, setResetToken] = useState(query.get('token') ?? '')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setMode(modeForPath(location.pathname))
    const params = new URLSearchParams(location.search)
    if (params.has('email')) setEmail(params.get('email') ?? '')
    if (params.has('token')) setResetToken(params.get('token') ?? '')
    setError('')
  }, [location.pathname, location.search])

  useEffect(() => {
    if (isAuthenticated && (mode === 'signin' || mode === 'signup')) {
      navigate('/app/overview', { replace: true })
    }
  }, [isAuthenticated, mode, navigate])

  const navigateMode = (nextMode: AuthMode) => {
    setMode(nextMode)
    setError('')
    setNotice('')
    if (nextMode !== 'reset') {
      navigate(nextMode === 'signup' ? '/signup' : nextMode === 'forgot' ? '/forgot-password' : '/signin', {
        replace: true,
      })
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setNotice('')

    if (!validEmail(email)) {
      setError('Enter a valid email address.')
      return
    }
    if (mode === 'signup') {
      if (name.trim().length < 2 || name.trim().length > 100) {
        setError('Name must be between 2 and 100 characters.')
        return
      }
      if (!validPassword(password)) {
        setError('Use 8–128 characters with at least one letter and one number.')
        return
      }
      if (password !== confirmPassword) {
        setError('The passwords do not match.')
        return
      }
    }
    if (mode === 'signin' && !password) {
      setError('Enter your password.')
      return
    }
    if (mode === 'reset') {
      if (!resetToken.trim()) {
        setError('Enter the password reset code from your email.')
        return
      }
      if (!validPassword(password)) {
        setError('Use 8–128 characters with at least one letter and one number.')
        return
      }
      if (password !== confirmPassword) {
        setError('The passwords do not match.')
        return
      }
    }

    setBusy(true)
    try {
      if (mode === 'signup') {
        await register(name.trim(), email.trim(), password)
        const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname
        navigate(from?.startsWith('/app/') ? from : '/app/overview', { replace: true })
      } else if (mode === 'signin') {
        await login(email.trim(), password)
        const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname
        navigate(from?.startsWith('/app/') ? from : '/app/overview', { replace: true })
      } else if (mode === 'forgot') {
        const response = await requestPasswordReset(email.trim())
        if (response.reset_token) {
          setResetToken(response.reset_token)
          setMode('reset')
          navigate('/reset-password', { replace: true })
          setNotice('For local development, use the reset code below. In production, check your email for the reset link.')
        } else {
          setNotice('If an account exists for that email, a password reset link has been sent.')
        }
      } else {
        await confirmPasswordReset(email.trim(), resetToken.trim(), password)
        setPassword('')
        setConfirmPassword('')
        setResetToken('')
        setMode('signin')
        navigate('/signin', { replace: true })
        setNotice('Password updated. Sign in with your new password.')
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The request could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  const title = mode === 'signup'
    ? 'Create your account'
    : mode === 'forgot'
      ? 'Reset your password'
      : mode === 'reset'
        ? 'Choose a new password'
        : 'Sign in'

  return (
    <div className="flex min-h-[82vh] items-center justify-center px-4 py-10 sm:px-5 sm:py-14">
      <div className="card grid w-full max-w-4xl overflow-hidden shadow-2xl md:grid-cols-12">
        <div className="relative hidden flex-col justify-between bg-slate-950 p-8 text-white md:col-span-5 md:flex">
          <img
            src="/images/hero-analytics.jpg"
            alt=""
            className="absolute inset-0 h-full w-full object-cover opacity-35"
          />
          <div className="relative">
            <Logo />
            <span className="mt-7 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-cyan-300 backdrop-blur">
              <ShieldCheck size={14} /> Private analytics workspace
            </span>
            <h2 className="mt-5 text-2xl font-extrabold leading-snug">
              Turn spreadsheets into executive intelligence.
            </h2>
            <p className="mt-3 text-sm text-slate-300">
              Your projects, datasets, SQL sessions, charts, and reports stay associated with your account.
            </p>
          </div>
          <p className="relative text-xs text-slate-400">
            Passwords are securely hashed. Sign-in requires a verified server session.
          </p>
        </div>

        <form onSubmit={submit} noValidate className="p-5 sm:p-8 md:col-span-7">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold">{title}</h1>
            {(mode === 'signup' || mode === 'signin') && (
              <button
                type="button"
                onClick={() => navigateMode(mode === 'signup' ? 'signin' : 'signup')}
                className="text-sm font-semibold text-brand hover:underline"
              >
                {mode === 'signup' ? 'Sign in' : 'Create account'}
              </button>
            )}
          </div>
          <p className="mt-2 text-sm text-muted">
            {mode === 'signup'
              ? 'Create a private Queryvance AI workspace.'
              : mode === 'forgot' || mode === 'reset'
                ? 'We’ll help you securely restore access to your account.'
                : 'Sign in to open your private analytics workspace.'}
          </p>

          {mode === 'signup' && (
            <label className="mt-6 block text-sm font-medium">
              Full name
              <input
                className="input mt-1"
                value={name}
                onChange={event => setName(event.target.value)}
                autoComplete="name"
                maxLength={100}
                required
              />
            </label>
          )}

          <label className="mt-5 block text-sm font-medium">
            Email
            <input
              className="input mt-1"
              type="email"
              value={email}
              onChange={event => setEmail(event.target.value)}
              autoComplete="email"
              required
              readOnly={mode === 'reset'}
            />
          </label>

          {mode === 'reset' && (
            <label className="mt-4 block text-sm font-medium">
              Password reset code
              <input
                className="input mt-1"
                value={resetToken}
                onChange={event => setResetToken(event.target.value)}
                autoComplete="one-time-code"
                required
              />
            </label>
          )}

          {(mode === 'signin' || mode === 'signup' || mode === 'reset') && (
            <>
              <label className="mt-4 block text-sm font-medium">
                {mode === 'reset' ? 'New password' : 'Password'}
                <div className="relative mt-1">
                  <input
                    className="input pr-10"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(value => !value)}
                    className="absolute right-3 top-2.5 text-muted hover:text-ink"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </label>
              {(mode === 'signup' || mode === 'reset') && (
                <label className="mt-4 block text-sm font-medium">
                  Confirm password
                  <input
                    className="input mt-1"
                    type="password"
                    value={confirmPassword}
                    onChange={event => setConfirmPassword(event.target.value)}
                    autoComplete="new-password"
                    required
                  />
                </label>
              )}
            </>
          )}

          {mode === 'signin' && (
            <button
              type="button"
              onClick={() => navigateMode('forgot')}
              className="mt-3 text-sm font-medium text-brand hover:underline"
            >
              Forgot password?
            </button>
          )}

          {mode === 'reset' && resetToken && !query.get('token') && (
            <div className="mt-3 rounded-lg bg-elev p-3 text-sm">
              <p className="font-semibold">Local development reset code</p>
              <code className="mt-1 block break-all select-all">{resetToken}</code>
            </div>
          )}

          {error && <p className="mt-4 text-sm text-rose-600" role="alert">{error}</p>}
          {notice && <p className="mt-4 text-sm text-emerald-700 dark:text-emerald-300" role="status">{notice}</p>}

          <button className="btn-primary mt-6 w-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" size={18} />}
            {mode === 'signup'
              ? 'Create account'
              : mode === 'forgot'
                ? 'Send reset link'
                : mode === 'reset'
                  ? 'Update password'
                  : 'Sign in to workspace'}
          </button>

          {mode !== 'signin' && (
            <button
              type="button"
              onClick={() => navigateMode('signin')}
              className="btn-soft mt-3 w-full"
            >
              <ArrowLeft size={15} /> Back to sign in
            </button>
          )}
          {mode === 'signin' && (
            <p className="mt-5 text-center text-sm text-muted">
              New to Queryvance AI?{' '}
              <Link to="/signup" className="font-semibold text-brand hover:underline">
                Create an account
              </Link>
            </p>
          )}
        </form>
      </div>
    </div>
  )
}
