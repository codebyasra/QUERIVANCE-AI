import { lazy, ReactNode, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import { ThemeProvider } from './context/ThemeContext'
import { WorkspaceProvider } from './context/WorkspaceContext'
import DashboardLayout from './layouts/DashboardLayout'
import PublicLayout from './layouts/PublicLayout'
import NotFound from './pages/NotFound'
import Home from './pages/public/Home'

const Features = lazy(() => import('./pages/public/Features'))
const Solutions = lazy(() => import('./pages/public/Solutions'))
const SignIn = lazy(() => import('./pages/public/SignIn'))

function RequireAuth({ children }: { children: ReactNode }) {
  const { authReady, isAuthenticated } = useAuth()
  const location = useLocation()

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted">
        Restoring your secure session…
      </div>
    )
  }
  if (!isAuthenticated) {
    return <Navigate to="/signin" replace state={{ from: location }} />
  }
  return children
}

const Overview = lazy(() => import('./pages/dashboard/Overview'))
const Workspace = lazy(() => import('./pages/dashboard/Workspace'))
const Datasets = lazy(() => import('./pages/dashboard/Datasets'))
const SQLWorkspace = lazy(() => import('./pages/dashboard/SQLWorkspace'))
const ProjectWorkspace = lazy(() => import('./pages/dashboard/ProjectWorkspace'))
const Documents = lazy(() => import('./pages/dashboard/Documents'))
const Visualizations = lazy(() => import('./pages/dashboard/Visualizations'))
const Insights = lazy(() => import('./pages/dashboard/Insights'))
const Reports = lazy(() => import('./pages/dashboard/Reports'))
const Settings = lazy(() => import('./pages/dashboard/Settings'))

export default function App() {
  return (
    <ThemeProvider>
      <WorkspaceProvider>
        <BrowserRouter>
          <Suspense
            fallback={
              <div className="flex min-h-[50vh] items-center justify-center p-10 text-sm text-muted">
                Loading Queryvance AI…
              </div>
            }
          >
            <Routes>
              <Route element={<PublicLayout />}>
                <Route path="/" element={<Home />} />
                <Route path="/features" element={<Features />} />
                <Route path="/solutions" element={<Solutions />} />
                <Route path="/signin" element={<SignIn />} />
                <Route path="/signup" element={<SignIn />} />
                <Route path="/forgot-password" element={<SignIn />} />
                <Route path="/reset-password" element={<SignIn />} />
              </Route>
              <Route
                path="/app"
                element={
                  <RequireAuth>
                    <DashboardLayout />
                  </RequireAuth>
                }
              >
                <Route index element={<Navigate to="overview" replace />} />
                <Route path="overview" element={<Overview />} />
                <Route path="workspace" element={<Workspace />} />
                <Route path="datasets" element={<Datasets />} />
                <Route path="sql" element={<SQLWorkspace />} />
                <Route path="projects" element={<ProjectWorkspace />} />
                <Route path="documents" element={<Documents />} />
                <Route path="visualizations" element={<Visualizations />} />
                <Route path="insights" element={<Insights />} />
                <Route path="reports" element={<Reports />} />
                <Route path="settings" element={<Settings />} />
              </Route>
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </WorkspaceProvider>
    </ThemeProvider>
  )
}
