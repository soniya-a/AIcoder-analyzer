import { useState } from 'react'
import { Cpu, Lock, Plus, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { useFocusSession } from '../focus/FocusSessionContext'
import {
  CRITICAL_PROTECTED_WINDOWS_PROCESSES,
  DEFAULT_BLOCKED_APPLICATIONS,
  getWindowsEnforcerStatus,
  rejectMidSessionPolicyMutation,
} from '../enforcer/windowsEnforcerClient'
import { saveStrictFocusOnboardingAndPreferences } from '../filters/strictFocusPreferences'
import type { BlockedApplicationRule } from '../lib/supabase'
import { StatusMessage } from './StatusMessage'

export function WindowsAppEnforcerCard() {
  const { user } = useAuth()
  const {
    timer,
    interruptedSession,
    strictPrefs,
    refreshStrictPrefs,
    enforcerStatus,
  } = useFocusSession()

  const isFocusActive =
    (timer?.mode === 'focus' && Boolean(timer.sessionId)) || Boolean(interruptedSession)

  const [apps, setApps] = useState<BlockedApplicationRule[]>(() =>
    strictPrefs.distractionBlocker.blocked_applications?.length
      ? strictPrefs.distractionBlocker.blocked_applications
      : DEFAULT_BLOCKED_APPLICATIONS.map((a) => ({ ...a }))
  )
  const [newAppName, setNewAppName] = useState('')
  const [newAppExe, setNewAppExe] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [isCheckingService, setIsCheckingService] = useState(false)
  const [liveServiceStatus, setLiveServiceStatus] = useState(enforcerStatus)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const currentService = liveServiceStatus ?? enforcerStatus
  const serviceConnected = Boolean(currentService?.serviceRunning)

  async function refreshServiceStatus() {
    setIsCheckingService(true)
    setError('')
    try {
      const st = await getWindowsEnforcerStatus()
      setLiveServiceStatus(st)
      if (st.serviceRunning) {
        setNotice(
          `Windows Enforcer Service connected (PID ${st.pid}, Named Pipe ${st.namedPipe}).`
        )
      } else {
        setError(
          'Windows Enforcer background daemon is not running on 127.0.0.1:49173. Start windows-enforcer/enforcer-daemon.mjs for OS-level process and registry enforcement.'
        )
      }
    } finally {
      setIsCheckingService(false)
    }
  }

  function updateApp(id: string, patch: Partial<BlockedApplicationRule>) {
    if (isFocusActive) return
    setApps((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item))
    )
    setNotice('')
    setError('')
  }

  function addCustomApp() {
    if (isFocusActive) return
    const rawExe = newAppExe.trim()
    const rawName = newAppName.trim() || rawExe
    if (!rawExe) {
      setError('Enter an executable name such as Telegram.exe.')
      return
    }
    const normalizedExe = rawExe.toLowerCase().endsWith('.exe')
      ? rawExe.trim()
      : `${rawExe.trim()}.exe`

    const isProtected = CRITICAL_PROTECTED_WINDOWS_PROCESSES.some(
      (prot) => prot.toLowerCase() === normalizedExe.toLowerCase()
    )
    if (isProtected) {
      setError(
        `${normalizedExe} is a protected Windows system or development process and cannot be added to the blocklist.`
      )
      return
    }
    if (apps.some((a) => a.executable.toLowerCase() === normalizedExe.toLowerCase())) {
      setError(`${normalizedExe} is already in your application list.`)
      return
    }

    setApps((current) => [
      ...current,
      {
        id: `app-${Date.now()}`,
        name: rawName,
        executable: normalizedExe,
        enabled: true,
        mode: 'enforce_block',
      },
    ])
    setNewAppName('')
    setNewAppExe('')
    setError('')
  }

  function removeApp(id: string) {
    if (isFocusActive) return
    setApps((current) => current.filter((a) => a.id !== id))
  }

  async function saveApplicationPolicy() {
    if (!user) return
    if (isFocusActive && timer?.sessionId) {
      await rejectMidSessionPolicyMutation({
        userId: user.id,
        sessionId: timer.sessionId,
        reason: 'Attempted to modify application blocklist while a focus session was locked.',
        attemptedChanges: { appCount: apps.length },
      })
      setError(
        'Active focus session policy is immutable. This mutation attempt was rejected and logged to focus_tamper_events.'
      )
      return
    }

    setIsSaving(true)
    setError('')
    setNotice('')
    try {
      await saveStrictFocusOnboardingAndPreferences(user.id, {
        cameraConsentGranted: strictPrefs.cameraConsentGranted,
        permittedSites: strictPrefs.codingMode.permitted_sites,
        codingEnabled: strictPrefs.codingMode.enabled,
        distractionSettings: {
          ...strictPrefs.distractionBlocker,
          blocked_applications: apps,
        },
      })
      await refreshStrictPrefs()
      setNotice(
        'Application blocking rules saved. Selected desktop applications will be blocked or audited during active focus sessions.'
      )
    } catch (saveErr) {
      setError(
        saveErr instanceof Error
          ? saveErr.message
          : 'Unable to save desktop application blocking rules.'
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <section className="surface coding-mode-card" aria-labelledby="windows-enforcer-title">
      <div className="coding-mode-heading">
        <div className="coding-mode-icon">
          <Cpu size={18} aria-hidden="true" />
        </div>
        <div>
          <p className="eyebrow">Windows Background Enforcement Engine</p>
          <h2 id="windows-enforcer-title">Desktop Application Blocking &amp; Service Health</h2>
        </div>
        <span
          className={`extension-status ${
            serviceConnected ? 'extension-status-connected' : 'extension-status-disconnected'
          }`}
          role="status"
        >
          <span />
          {serviceConnected
            ? 'Windows Enforcer active'
            : 'Windows Enforcer offline (Browser-only mode)'}
        </span>
      </div>

      <p className="coding-mode-description">
        During an active focus session, the Windows Enforcement Service locks your canonical SHA-256
        policy snapshot using a monotonic timer, applies Chrome &amp; Edge Managed URL policies
        (<code>URLBlocklist</code> / <code>URLAllowlist</code>), enforces Windows Explorer{' '}
        <code>DisallowRun</code> policies, and closes distracting desktop applications while
        preserving critical Windows system and IDE processes.
      </p>

      {currentService?.activeSessionLock && (
        <StatusMessage kind="info">
          <Lock size={14} aria-hidden="true" />{' '}
          <strong>Immutable Session Policy Locked:</strong> Hash{' '}
          <code>{currentService.activeSessionLock.policyHash.slice(0, 24)}…</code> · Layers:{' '}
          <code>{currentService.activeSessionLock.activeLayers.join(', ')}</code>
        </StatusMessage>
      )}

      <div className="coding-extension-connect">
        <div>
          <strong>Critical Protected Windows &amp; Coding Processes (Never Blocked)</strong>
          <p>
            Hardcoded allowlist: <code>{CRITICAL_PROTECTED_WINDOWS_PROCESSES.slice(0, 10).join(', ')}</code>,{' '}
            <code>Code.exe</code>, <code>Antigravity.exe</code>, <code>node.exe</code>.
          </p>
        </div>
        <div className="coding-extension-controls">
          <button
            className="button-secondary"
            type="button"
            disabled={isCheckingService}
            onClick={() => void refreshServiceStatus()}
          >
            <ShieldCheck size={15} />
            {isCheckingService ? 'Checking service…' : 'Verify Windows Service'}
          </button>
        </div>
      </div>

      <div className="coding-site-heading">
        <div>
          <h3>Distracting desktop applications</h3>
          <p>
            Choose whether each application is strictly closed (<code>WM_CLOSE</code> +{' '}
            <code>DisallowRun</code>) or logged in detection-only mode during focus sessions.
          </p>
        </div>
        <span>{apps.filter((a) => a.enabled).length} enabled</span>
      </div>

      <div className="coding-site-list">
        {apps.map((app) => (
          <div className="coding-site-row" key={app.id}>
            <div style={{ flex: 1 }}>
              <strong>{app.name}</strong>{' '}
              <code style={{ fontSize: '0.82rem', opacity: 0.8 }}>({app.executable})</code>
            </div>
            <select
              aria-label={`Enforcement mode for ${app.name}`}
              value={app.mode || 'enforce_block'}
              disabled={isFocusActive}
              onChange={(e) =>
                updateApp(app.id, {
                  mode: e.currentTarget.value as 'detect_only' | 'enforce_block',
                })
              }
              style={{ marginRight: '8px' }}
            >
              <option value="enforce_block">Block &amp; close</option>
              <option value="detect_only">Detect only</option>
            </select>
            <label className="coding-site-enabled">
              <input
                type="checkbox"
                checked={app.enabled}
                disabled={isFocusActive}
                onChange={(e) => updateApp(app.id, { enabled: e.currentTarget.checked })}
              />
              <span>{app.enabled ? 'Active' : 'Ignored'}</span>
            </label>
            <button
              className="icon-button coding-site-remove"
              type="button"
              aria-label={`Remove ${app.name}`}
              disabled={isFocusActive}
              onClick={() => removeApp(app.id)}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
      </div>

      <div className="coding-site-add">
        <input
          value={newAppName}
          placeholder="App label (e.g. Telegram)"
          disabled={isFocusActive}
          onChange={(e) => setNewAppName(e.currentTarget.value)}
        />
        <input
          value={newAppExe}
          placeholder="Executable (e.g. Telegram.exe)"
          disabled={isFocusActive}
          onChange={(e) => setNewAppExe(e.currentTarget.value)}
        />
        <button
          className="button-secondary"
          type="button"
          disabled={isFocusActive || !newAppExe.trim()}
          onClick={addCustomApp}
        >
          <Plus size={15} /> Add executable
        </button>
      </div>

      <div className="coding-mode-footer">
        <button
          className="button-primary"
          type="button"
          disabled={isSaving || isFocusActive}
          onClick={() => void saveApplicationPolicy()}
        >
          <ShieldAlert size={15} />
          {isSaving ? 'Saving…' : 'Save Application Rules'}
        </button>
        <span>
          {isFocusActive
            ? 'Application rules are locked while a focus session is in progress.'
            : 'Rules lock automatically when a focus session starts.'}
        </span>
      </div>

      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
    </section>
  )
}

