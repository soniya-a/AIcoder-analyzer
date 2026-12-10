import { useState, type ReactNode } from 'react'
import {
  BarChart3,
  Camera,
  LayoutDashboard,
  LogOut,
  Menu,
  Puzzle,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  X,
} from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { clearExtensionPolicy } from '../filters/codingModeExtension'
import { useFocusSession } from '../focus/FocusSessionContext'
import { Brand } from './Brand'
import { NeuralNetworkBackground } from './NeuralNetworkBackground'
import { SessionCompletionModal } from './SessionCompletionModal'
import { StatusMessage } from './StatusMessage'
import { StrictOnboardingModal } from './StrictOnboardingModal'

const navigation = [
  { label: 'Dashboard', to: '/', icon: LayoutDashboard },
  { label: 'Focus session', to: '/focus', icon: Timer },
  { label: 'Filters', to: '/filters', icon: SlidersHorizontal },
  { label: 'Reports', to: '/reports', icon: BarChart3 },
  { label: 'Settings', to: '/settings', icon: Settings },
]

const pageTitles: Record<string, string> = {
  '/': 'Dashboard',
  '/focus': 'Focus session',
  '/filters': 'Filters',
  '/reports': 'Reports',
  '/settings': 'Settings',
}

function getCameraTopbarLabel(cameraSnapshot: {
  isMonitoring: boolean
  isStarting: boolean
  attentionStatus: string
  permissionState: string
}): { text: string; tone: 'ok' | 'warn' | 'bad' | 'idle' } {
  if (cameraSnapshot.isStarting) {
    return { text: 'Camera starting…', tone: 'idle' }
  }
  if (!cameraSnapshot.isMonitoring) {
    if (cameraSnapshot.permissionState === 'denied') {
      return { text: 'Camera permission denied', tone: 'bad' }
    }
    return { text: 'Camera inactive', tone: 'warn' }
  }
  if (cameraSnapshot.attentionStatus === 'focused') {
    return { text: 'Camera: Focused (Green)', tone: 'ok' }
  }
  if (cameraSnapshot.attentionStatus === 'distracted') {
    return { text: 'Camera: Looking away (Yellow)', tone: 'warn' }
  }
  if (
    cameraSnapshot.attentionStatus === 'not_detected' ||
    cameraSnapshot.attentionStatus === 'unavailable'
  ) {
    return { text: 'Camera: No face (Red)', tone: 'bad' }
  }
  return { text: 'Camera: Active', tone: 'ok' }
}

export function AppLayout({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth()
  const {
    isLoading: focusLoading,
    isSaving,
    isStarting,
    stop,
    timer,
    cameraSnapshot,
    isExtensionConnected,
    isPolicySynchronized,
  } = useFocusSession()
  const location = useLocation()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const displayName =
    user?.user_metadata.display_name ||
    user?.user_metadata.full_name ||
    user?.user_metadata.name ||
    user?.email?.split('@')[0] ||
    'Your account'
  const initials = displayName.slice(0, 2)
  const cameraBadge = getCameraTopbarLabel(cameraSnapshot)

  async function handleSignOut() {
    setSigningOut(true)
    setSignOutError('')
    try {
      if (timer) await stop()
      if (user) {
        await clearExtensionPolicy(user.id).catch(() => undefined)
      }
      await signOut()
      navigate('/login', { replace: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to sign out. Please try again.'
      setSignOutError(message)
    } finally {
      setSigningOut(false)
    }
  }

  function closeMenu() {
    setMenuOpen(false)
  }

  return (
    <div className="app-shell">
      <button
        className={`sidebar-backdrop${menuOpen ? ' visible' : ''}`}
        type="button"
        aria-label="Close navigation menu"
        onClick={closeMenu}
      />
      <aside className={`sidebar${menuOpen ? ' open' : ''}`} aria-label="Main navigation">
        <Brand />
        <p className="nav-label">Workspace</p>
        <nav className="primary-nav">
          {navigation.map(({ label, to, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              onClick={closeMenu}
            >
              <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <strong>Built for focused work</strong>
            Your account and workspace settings are private to you.
          </div>
          <div className="user-row">
            <span className="avatar" aria-hidden="true">{initials}</span>
            <div className="user-info">
              <strong>{displayName}</strong>
              <span>{user?.email}</span>
            </div>
            <button
              className="signout-button"
              type="button"
              aria-label="Sign out"
              title="Sign out"
              disabled={signingOut || focusLoading || isSaving || isStarting}
              onClick={() => void handleSignOut()}
            >
              {signingOut ? <span className="spinner" /> : <LogOut size={16} />}
            </button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <NeuralNetworkBackground />
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button mobile-menu-button"
              type="button"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <div className="breadcrumbs">
              Workspace <span aria-hidden="true">/</span>{' '}
              <strong>{pageTitles[location.pathname] ?? 'Dashboard'}</strong>
            </div>
          </div>
          <div className="topbar-right">
            <span
              className={`topbar-indicator topbar-indicator--${cameraBadge.tone}`}
              aria-live="polite"
              title="Live camera attention monitoring state"
            >
              <Camera size={14} aria-hidden="true" />
              <span>{cameraBadge.text}</span>
            </span>
            <span
              className={`topbar-indicator topbar-indicator--${
                isPolicySynchronized ? 'ok' : isExtensionConnected ? 'warn' : 'bad'
              }`}
              aria-live="polite"
              title="Chrome extension connection and policy sync status"
            >
              <Puzzle size={14} aria-hidden="true" />
              <span>
                {isPolicySynchronized
                  ? 'Extension synced'
                  : isExtensionConnected
                    ? 'Extension unsynced'
                    : 'Extension disconnected'}
              </span>
            </span>
            <span className="secure-label">
              <ShieldCheck size={14} aria-hidden="true" />
              <span>Private workspace</span>
            </span>
          </div>
        </header>
        <div className="page-content">
          {signOutError && <StatusMessage kind="error">{signOutError}</StatusMessage>}
          {children}
        </div>
      </main>

      <StrictOnboardingModal />
      <SessionCompletionModal />
    </div>
  )
}
