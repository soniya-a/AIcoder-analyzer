import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth/AuthContext'
import { AuthProvider } from './auth/AuthProvider'
import { AppLayout } from './components/AppLayout'
import { FocusSessionProvider } from './focus/FocusSessionProvider'
import './App.css'

const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })))
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const FiltersPage = lazy(() => import('./pages/FiltersPage').then((m) => ({ default: m.FiltersPage })))
const FocusPage = lazy(() => import('./pages/FocusPage').then((m) => ({ default: m.FocusPage })))
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))

function RouteLoading() {
  return (
    <main className="loading-screen" aria-live="polite">
      <span className="spinner" />
      <p>Loading view…</p>
    </main>
  )
}

function ProtectedRoutes() {
  const { isLoading, user } = useAuth()

  if (isLoading) {
    return (
      <main className="loading-screen" aria-live="polite">
        <span className="spinner" />
        <p>Loading your workspace…</p>
      </main>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  return (
    <FocusSessionProvider key={user.id} userId={user.id}>
      <AppLayout>
        <Suspense fallback={<RouteLoading />}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/focus" element={<FocusPage />} />
            <Route path="/filters" element={<FiltersPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppLayout>
    </FocusSessionProvider>
  )
}

function AuthRoutes() {
  const { user, isLoading, isPasswordRecovery } = useAuth()

  if (isLoading) {
    return (
      <main className="loading-screen" aria-live="polite">
        <span className="spinner" />
        <p>Loading your workspace…</p>
      </main>
    )
  }

  if (isPasswordRecovery) {
    return (
      <Suspense fallback={<RouteLoading />}>
        <Routes>
          <Route path="/login" element={<AuthPage mode="recovery" />} />
          <Route path="/auth/callback" element={<AuthPage mode="recovery" />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Suspense>
    )
  }

  return (
    <Suspense fallback={<RouteLoading />}>
      <Routes>
        <Route
          path="/login"
          element={user ? <Navigate to="/" replace /> : <AuthPage mode="login" />}
        />
        <Route
          path="/register"
          element={user ? <Navigate to="/" replace /> : <AuthPage mode="register" />}
        />
        <Route
          path="/auth/callback"
          element={user ? <Navigate to="/" replace /> : <AuthPage mode="login" />}
        />
        <Route path="/*" element={<ProtectedRoutes />} />
      </Routes>
    </Suspense>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AuthRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
