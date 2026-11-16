import { useCallback, useEffect, useState } from 'react'
import {
  AlertOctagon,
  CheckCircle2,
  Cpu,
  Globe,
  Monitor,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { PageHeading } from '../components/PageHeading'
import { StatusMessage } from '../components/StatusMessage'
import { useFocusSession } from '../focus/FocusSessionContext'
import {
  APPROVED_WEBSITE_CATEGORIES,
  CENTRAL_APPROVED_DOMAINS,
  CENTRAL_BLOCKED_DOMAINS,
  CENTRAL_POLICY_VERSION,
  CENTRAL_PROTECTED_PROCESSES,
  CENTRAL_RESTRICTED_APPLICATIONS,
  EXPLICITLY_BLOCKED_WEBSITES,
} from '../filters/centralPolicy'
import {
  EXTENSION_STATUS_EVENT,
  getExtensionStatus,
  syncExtensionPolicy,
  type ExtensionStatus,
} from '../filters/codingModeExtension'
import {
  getWindowsEnforcerStatus,
  type EnforcerServiceStatus,
} from '../enforcer/windowsEnforcerClient'
import { useAuth } from '../auth/AuthContext'

export function FiltersPage() {
  const { user } = useAuth()
  const {
    timer,
    interruptedSession,
    extensionStatus: initialExtStatus,
    enforcerStatus: initialWinStatus,
  } = useFocusSession()

  const isFocusActive =
    (timer?.mode === 'focus' && Boolean(timer.sessionId)) || Boolean(interruptedSession)

  const [extStatus, setExtStatus] = useState<ExtensionStatus | null>(initialExtStatus)
  const [winStatus, setWinStatus] = useState<EnforcerServiceStatus | null>(initialWinStatus)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [approvedExpanded, setApprovedExpanded] = useState(true)
  const [restrictedExpanded, setRestrictedExpanded] = useState(true)
  const [appsExpanded, setAppsExpanded] = useState(true)

  const refreshAllStatus = useCallback(async () => {
    setIsRefreshing(true)
    setError('')
    try {
      // 1. Check Chrome Extension
      let currentExt: ExtensionStatus | null = null
      try {
        currentExt = await getExtensionStatus()
        if (user && currentExt.connected) {
          currentExt = await syncExtensionPolicy(user.id, isFocusActive)
        }
      } catch {
        currentExt = null
      }
      setExtStatus(currentExt)

      // 2. Check Windows Service
      let currentWin: EnforcerServiceStatus | null = null
      try {
        currentWin = await getWindowsEnforcerStatus()
      } catch {
        currentWin = null
      }
      setWinStatus(currentWin)

      setLastSyncTime(new Date().toLocaleTimeString())
      setNotice('Health status refreshed from live system layers.')
    } catch (refreshErr) {
      setError(
        refreshErr instanceof Error
          ? refreshErr.message
          : 'Unable to verify system enforcement layers.'
      )
    } finally {
      setIsRefreshing(false)
    }
  }, [isFocusActive, user])

  useEffect(() => {
    const initTimer = window.setTimeout(() => {
      void refreshAllStatus()
    }, 0)
    const handleExtEvent = (e: Event) => {
      const detail = (e as CustomEvent<ExtensionStatus>).detail
      if (detail && 'connected' in detail) {
        setExtStatus(detail)
      }
    }
    window.addEventListener(EXTENSION_STATUS_EVENT, handleExtEvent)
    const interval = window.setInterval(() => {
      void refreshAllStatus()
    }, 15000)
    return () => {
      window.clearTimeout(initTimer)
      window.removeEventListener(EXTENSION_STATUS_EVENT, handleExtEvent)
      window.clearInterval(interval)
    }
  }, [refreshAllStatus])

  const isExtensionConnected = Boolean(extStatus?.connected)
  const isWindowsServiceOnline = Boolean(winStatus?.serviceRunning)
  const isBrowserEnforcementActive = Boolean(
    isFocusActive && isExtensionConnected && (extStatus?.policySynced || extStatus?.focusModeActive)
  )
  const isAppEnforcementActive = Boolean(
    isFocusActive && isWindowsServiceOnline && winStatus?.activeSessionLock
  )

  const sessionStatusText = isFocusActive
    ? timer?.phase === 'paused'
      ? 'Paused (Restrictions Active)'
      : 'Active Focus (Locked)'
    : 'Idle'

  return (
    <div className="holo-page-container">
      <PageHeading
        eyebrow="Centrally Maintained Security Architecture"
        title="Focus Policy & System Enforcement"
        description="Version-controlled default-deny allowlist, restricted distracting targets, and verified status across Chrome and Windows layers."
      />

      {/* HEALTH INFORMATION BAR */}
      <section className="surface" style={{ padding: '20px', marginBottom: '24px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            marginBottom: '16px',
            borderBottom: '1px solid var(--border)',
            paddingBottom: '14px',
          }}
        >
          <div>
            <span
              style={{
                textTransform: 'uppercase',
                fontSize: '0.75rem',
                fontWeight: 700,
                letterSpacing: '0.05em',
                color: 'var(--muted)',
              }}
            >
              Enforcement Health Telemetry
            </span>
            <h3 style={{ margin: '4px 0 0 0', fontSize: '1.15rem' }}>
              Multi-Layer Enforcement Engine
            </h3>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
              Policy Version: <strong>v{CENTRAL_POLICY_VERSION}</strong>
              {lastSyncTime ? ` · Checked at ${lastSyncTime}` : ''}
            </span>
            <button
              className="button-secondary"
              type="button"
              disabled={isRefreshing}
              onClick={() => void refreshAllStatus()}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <RefreshCw size={14} className={isRefreshing ? 'spinner' : ''} />
              {isRefreshing ? 'Checking…' : 'Verify Status'}
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: '14px',
          }}
        >
          {/* Windows Enforcer Host */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              border: '1px solid var(--border)',
              backgroundColor: isWindowsServiceOnline
                ? 'rgba(16, 185, 129, 0.08)'
                : 'rgba(239, 68, 68, 0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <Cpu size={16} />
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>Windows Enforcer (Desktop Host)</span>
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
              {isWindowsServiceOnline ? (
                <span style={{ color: '#10b981' }}>Online (PID {winStatus?.pid})</span>
              ) : (
                <span style={{ color: '#ef4444' }}>Offline</span>
              )}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: '2px' }}>
              {isWindowsServiceOnline
                ? 'Prototype Daemon (User Session)'
                : 'Offline (SCM Unregistered)'}
            </div>
          </div>

          {/* Chrome Extension */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              border: '1px solid var(--border)',
              backgroundColor: isExtensionConnected
                ? 'rgba(16, 185, 129, 0.08)'
                : 'rgba(239, 68, 68, 0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <Globe size={16} />
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>Chrome Extension</span>
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
              {isExtensionConnected ? (
                <span style={{ color: '#10b981' }}>Connected</span>
              ) : (
                <span style={{ color: '#ef4444' }}>Disconnected</span>
              )}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: '2px' }}>
              {isExtensionConnected ? 'DNR Bridge confirmed' : 'Load unpacked in chrome://extensions'}
            </div>
          </div>

          {/* Browser Enforcement */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              border: '1px solid var(--border)',
              backgroundColor: isBrowserEnforcementActive
                ? 'rgba(16, 185, 129, 0.08)'
                : 'rgba(107, 114, 128, 0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <ShieldCheck size={16} />
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>Browser Extension (DNR)</span>
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
              {isBrowserEnforcementActive ? (
                <span style={{ color: '#10b981' }}>Active (DNR Rules)</span>
              ) : (
                <span style={{ color: 'var(--muted)' }}>Inactive</span>
              )}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: '2px' }}>
              {isBrowserEnforcementActive
                ? 'Default-Deny + Central Policy'
                : 'Activates automatically during focus'}
            </div>
          </div>

          {/* Desktop App Enforcement */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              border: '1px solid var(--border)',
              backgroundColor: isAppEnforcementActive
                ? 'rgba(16, 185, 129, 0.08)'
                : 'rgba(107, 114, 128, 0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <Monitor size={16} />
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>App Enforcement</span>
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
              {isAppEnforcementActive ? (
                <span style={{ color: '#10b981' }}>Active (Enforce Block)</span>
              ) : (
                <span style={{ color: 'var(--muted)' }}>
                  {isWindowsServiceOnline ? 'Ready for Session' : 'Unavailable'}
                </span>
              )}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: '2px' }}>
              {isAppEnforcementActive ? 'Disallowed apps terminated' : 'Protected IDEs preserved'}
            </div>
          </div>

          {/* Focus Session State */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              border: '1px solid var(--border)',
              backgroundColor: isFocusActive
                ? 'rgba(59, 130, 246, 0.08)'
                : 'rgba(107, 114, 128, 0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <Shield size={16} />
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>Focus Session</span>
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
              <span style={{ color: isFocusActive ? '#3b82f6' : 'var(--muted)' }}>
                {sessionStatusText}
              </span>
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: '2px' }}>
              {isFocusActive ? 'Policy locked immutably' : 'Start timer from Dashboard'}
            </div>
          </div>
        </div>

        {error && <StatusMessage kind="error">{error}</StatusMessage>}
        {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
      </section>

      {/* SECTION 1: APPROVED WEBSITES */}
      <section className="surface holo-panel" style={{ padding: '24px', marginBottom: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <CheckCircle2 size={20} color="#10b981" />
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>1. Approved Websites</h2>
          </div>
          <button
            type="button"
            className="holo-toggle-btn"
            onClick={() => setApprovedExpanded((prev) => !prev)}
            aria-expanded={approvedExpanded}
          >
            {approvedExpanded ? 'Collapse' : 'Expand'}
          </button>
        </div>
        <p style={{ margin: '0 0 18px 0', color: 'var(--muted)', fontSize: '0.92rem' }}>
          Version-controlled administrator allowlist ({CENTRAL_APPROVED_DOMAINS.length} approved
          domains). During active focus sessions, default-deny architecture permits only these
          domains, localhost, and required authentication endpoints.
        </p>

        {approvedExpanded && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {APPROVED_WEBSITE_CATEGORIES.map((cat) => (
            <div
              key={cat.category}
              style={{
                border: '1px solid var(--border)',
                borderRadius: '8px',
                padding: '16px',
                backgroundColor: 'rgba(255, 255, 255, 0.02)',
              }}
            >
              <div style={{ marginBottom: '10px' }}>
                <strong style={{ fontSize: '0.98rem' }}>{cat.category}</strong>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                  {cat.description}
                </div>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                  gap: '8px',
                }}
              >
                {cat.domains.map((item) => (
                  <div
                    key={item.domain}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(16, 185, 129, 0.05)',
                      border: '1px solid rgba(16, 185, 129, 0.2)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{item.domain}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                        {item.label} ({item.note})
                      </div>
                    </div>
                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: '4px',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        backgroundColor: '#10b981',
                        color: '#ffffff',
                      }}
                    >
                      Allowed
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        )}
      </section>

      {/* SECTION 2: RESTRICTED WEBSITES */}
      <section className="surface holo-panel" style={{ padding: '24px', marginBottom: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <XCircle size={20} color="#ef4444" />
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>2. Restricted Websites</h2>
          </div>
          <button
            type="button"
            className="holo-toggle-btn"
            onClick={() => setRestrictedExpanded((prev) => !prev)}
            aria-expanded={restrictedExpanded}
          >
            {restrictedExpanded ? 'Collapse' : 'Expand'}
          </button>
        </div>
        <p style={{ margin: '0 0 18px 0', color: 'var(--muted)', fontSize: '0.92rem' }}>
          Explicitly restricted distraction and social platforms ({CENTRAL_BLOCKED_DOMAINS.length}{' '}
          domains, including all subdomains, video, and Shorts pages). Intercepted and blocked
          automatically at both Chrome DNR and OS Managed Policy layers.
        </p>

        {restrictedExpanded && (
          <div
            style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: '8px',
          }}
        >
          {EXPLICITLY_BLOCKED_WEBSITES.map((item) => (
            <div
              key={item.domain}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 12px',
                borderRadius: '6px',
                backgroundColor: 'rgba(239, 68, 68, 0.05)',
                border: '1px solid rgba(239, 68, 68, 0.2)',
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{item.domain}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                  {item.label} · {item.category}
                </div>
              </div>
              <span
                style={{
                  padding: '2px 8px',
                  borderRadius: '4px',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  backgroundColor: '#ef4444',
                  color: '#ffffff',
                }}
              >
                Blocked
              </span>
            </div>
          ))}
        </div>
        )}
      </section>

      {/* SECTION 3: DESKTOP APPLICATION RESTRICTIONS */}
      <section className="surface holo-panel" style={{ padding: '24px', marginBottom: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ShieldAlert size={20} color="#f59e0b" />
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>3. Desktop Application Restrictions</h2>
          </div>
          <button
            type="button"
            className="holo-toggle-btn"
            onClick={() => setAppsExpanded((prev) => !prev)}
            aria-expanded={appsExpanded}
          >
            {appsExpanded ? 'Collapse' : 'Expand'}
          </button>
        </div>
        <p style={{ margin: '0 0 18px 0', color: 'var(--muted)', fontSize: '0.92rem' }}>
          Enforced by the Windows Enforcement Service during active focus sessions. Distracting
          desktop apps are prevented from launching via Windows Explorer <code>DisallowRun</code> and
          graceful <code>WM_CLOSE</code> / process termination, while critical system components and
          IDEs are strictly protected.
        </p>

        {appsExpanded && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
          {/* Restricted Applications */}
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: '8px',
              padding: '16px',
              backgroundColor: 'rgba(255, 255, 255, 0.02)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px' }}>
              <AlertOctagon size={16} color="#ef4444" />
              <strong style={{ fontSize: '0.95rem' }}>Restricted Applications</strong>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {CENTRAL_RESTRICTED_APPLICATIONS.map((app) => (
                <div
                  key={app.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(239, 68, 68, 0.05)',
                    border: '1px solid rgba(239, 68, 68, 0.15)',
                  }}
                >
                  <div>
                    <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>{app.name}</span>{' '}
                    <code style={{ fontSize: '0.78rem', opacity: 0.8 }}>({app.executable})</code>
                  </div>
                  <span
                    style={{
                      padding: '2px 6px',
                      borderRadius: '4px',
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      backgroundColor: '#ef4444',
                      color: '#ffffff',
                    }}
                  >
                    Enforce Block
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Protected Applications */}
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: '8px',
              padding: '16px',
              backgroundColor: 'rgba(255, 255, 255, 0.02)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px' }}>
              <ShieldCheck size={16} color="#10b981" />
              <strong style={{ fontSize: '0.95rem' }}>Protected Processes (Never Blocked)</strong>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {CENTRAL_PROTECTED_PROCESSES.map((proc) => (
                <div
                  key={proc.executable}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(16, 185, 129, 0.05)',
                    border: '1px solid rgba(16, 185, 129, 0.15)',
                  }}
                >
                  <div>
                    <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>{proc.name}</span>{' '}
                    <code style={{ fontSize: '0.78rem', opacity: 0.8 }}>({proc.executable})</code>
                    <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                      {proc.purpose}
                    </div>
                  </div>
                  <span
                    style={{
                      padding: '2px 6px',
                      borderRadius: '4px',
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      backgroundColor: '#10b981',
                      color: '#ffffff',
                    }}
                  >
                    Protected
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
        )}
      </section>

      <div className="info-banner" style={{ marginTop: '20px' }}>
        <ShieldCheck size={16} aria-hidden="true" />
        <span>
          <strong>Centralized Policy Security:</strong> Ordinary user dashboard controls cannot mutate
          enforcement rules. Stopping camera monitoring halts video processing while focus-session
          restrictions remain locked until authenticated session completion.
        </span>
      </div>
    </div>
  )
}
