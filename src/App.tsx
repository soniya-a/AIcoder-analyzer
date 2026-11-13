import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth/AuthContext'
import { AuthProvider } from './auth/AuthProvider'
import { AppLayout } from './components/AppLayout'
import { AuthPage } from './pages/AuthPage'
import { DashboardPage } from './pages/DashboardPage'
import { FiltersPage } from './pages/FiltersPage'
import { FocusPage } from './pages/FocusPage'
import { ReportsPage } from './pages/ReportsPage'
import { SettingsPage } from './pages/SettingsPage'
import { FocusSessionProvider } from './focus/FocusSessionProvider'
import './App.css'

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
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/focus" element={<FocusPage />} />
          <Route path="/filters" element={<FiltersPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppLayout>
    </FocusSessionProvider>
  )
}

function AuthRoutes() {
  const { user, isLoading } = useAuth()

  if (isLoading) {
    return (
      <main className="loading-screen" aria-live="polite">
        <span className="spinner" />
        <p>Loading your workspace…</p>
      </main>
    )
  }

  return (
    <Routes>
      <Route
        path="/login"
        element={user ? <Navigate to="/" replace /> : <AuthPage mode="login" />}
      />
      <Route
        path="/register"
        element={user ? <Navigate to="/" replace /> : <AuthPage mode="register" />}
      />
      <Route path="/*" element={<ProtectedRoutes />} />
    </Routes>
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
