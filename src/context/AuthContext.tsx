import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import {
  AuthUser,
  clearAuthToken,
  fetchCurrentUser,
  getAuthToken,
  loginAccount,
  logoutAccount,
  registerAccount,
  registerAuthUnauthorizedHandler,
  setAuthToken,
  updateAccountProfile,
} from '../services/api'

interface AuthContextValue {
  user: AuthUser | null
  token: string | null
  authReady: boolean
  isAuthenticated: boolean
  login: (email: string, password: string) => Promise<AuthUser>
  register: (fullName: string, email: string, password: string) => Promise<AuthUser>
  logout: () => Promise<void>
  refreshUser: () => Promise<AuthUser | null>
  updateAccount: (patch: {
    full_name?: string
    role?: string
    workspace_name?: string
  }) => Promise<AuthUser>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function clearScopedBrowserSession(): void {
  sessionStorage.removeItem('qv_sql_session_id')
  sessionStorage.removeItem('qv_sql_session_token')
  sessionStorage.removeItem('qv_project_owner_token')
  localStorage.removeItem('qv_project_owner_token')
  localStorage.removeItem('qv_data_owner_token')
  localStorage.removeItem('qv_project_active_id')
  localStorage.removeItem('qv_sql_history')
  localStorage.removeItem('qv_saved_sql_queries')
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [token, setToken] = useState<string | null>(() => getAuthToken() || null)
  const [authReady, setAuthReady] = useState(false)

  const clearAuthSession = useCallback(() => {
    clearAuthToken()
    clearScopedBrowserSession()
    setToken(null)
    setUser(null)
  }, [])

  useEffect(() => {
    registerAuthUnauthorizedHandler(clearAuthSession)
    return () => registerAuthUnauthorizedHandler(null)
  }, [clearAuthSession])

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    const existing = getAuthToken()
    if (!existing) {
      setUser(null)
      setToken(null)
      setAuthReady(true)
      return null
    }
    try {
      const res = await fetchCurrentUser()
      setUser(res.user)
      setToken(existing)
      return res.user
    } catch {
      clearAuthSession()
      return null
    } finally {
      setAuthReady(true)
    }
  }, [clearAuthSession])

  useEffect(() => {
    void refreshUser()
  }, [refreshUser])

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const res = await loginAccount(email, password)
    clearScopedBrowserSession()
    setAuthToken(res.access_token)
    setToken(res.access_token)
    setUser(res.user)
    setAuthReady(true)
    return res.user
  }, [])

  const register = useCallback(
    async (fullName: string, email: string, password: string): Promise<AuthUser> => {
      const res = await registerAccount(fullName, email, password)
      clearScopedBrowserSession()
      setAuthToken(res.access_token)
      setToken(res.access_token)
      setUser(res.user)
      setAuthReady(true)
      return res.user
    },
    []
  )

  const logout = useCallback(async () => {
    try {
      await logoutAccount()
    } catch {
      // Clear local session regardless of network availability
    } finally {
      clearAuthSession()
    }
  }, [clearAuthSession])

  const updateAccount = useCallback(
    async (patch: { full_name?: string; role?: string; workspace_name?: string }) => {
      const res = await updateAccountProfile(patch)
      setUser(res.user)
      return res.user
    },
    []
  )

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        authReady,
        isAuthenticated: Boolean(user && token),
        login,
        register,
        logout,
        refreshUser,
        updateAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
