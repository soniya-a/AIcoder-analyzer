import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Ban, Lock, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { StatusMessage } from './StatusMessage'
import { useFocusSession } from '../focus/FocusSessionContext'
import {
  DEFAULT_DISTRACTION_SETTINGS,
  findPolicyConflicts,
  getEnabledDistractionSites,
  MAX_DISTRACTION_SITES,
  validateCustomDistractionSites,
  validateDistractionCategories,
  type DistractionBlockerSettings,
} from '../filters/distractionBlocker'
import {
  DEFAULT_PERMITTED_SITES,
  normalizeWebsiteDomain,
  validatePermittedSites,
  type PermittedWebsite,
} from '../filters/codingMode'
import {
  EXTENSION_STATUS_EVENT,
  getExtensionStatus,
  getBlockedAttemptMetrics,
  syncExtensionPolicy,
  type BlockedAttemptEvent,
  type ExtensionStatus,
} from '../filters/codingModeExtension'
import {
  createStrictDefaultDistractionSettings,
  isMissingSchemaError,
  readCachedStrictFocusPreferences,
  saveStrictFocusOnboardingAndPreferences,
} from '../filters/strictFocusPreferences'
import { supabase } from '../lib/supabase'

function formatEventTime(timestamp: string): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString()
}

export function DistractionBlockerCard() {
  const { user } = useAuth()
  const {
    timer,
    interruptedSession,
    extensionSyncError,
    isLoading: focusLoading,
    strictPrefs,
    refreshStrictPrefs,
  } = useFocusSession()
  const focusActive = (timer?.mode === 'focus' && Boolean(timer.sessionId))
    || Boolean(interruptedSession)
  const [settings, setSettings] = useState<DistractionBlockerSettings | null>(null)
  const [codingEnabled, setCodingEnabled] = useState(false)
  const [codingSites, setCodingSites] = useState<PermittedWebsite[]>([])
  const [newDomain, setNewDomain] = useState('')
  const [blockedCount, setBlockedCount] = useState(0)
  const [recentEvents, setRecentEvents] = useState<BlockedAttemptEvent[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [isConnected, setIsConnected] = useState(false)
  const [isPolicySynced, setIsPolicySynced] = useState(false)
  const [isEnforced, setIsEnforced] = useState(false)
  const [isFocusModeEnforced, setIsFocusModeEnforced] = useState(false)
  const [isTemporarilyUnlocked, setIsTemporarilyUnlocked] = useState(false)
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')
  const [notice, setNotice] = useState('')

  const applyExtensionStatus = useCallback((status: ExtensionStatus) => {
    const matchesUser = status.connected === true && Boolean(user) && status.userId === user?.id
    setIsConnected(status.connected === true)
    setIsPolicySynced(matchesUser && status.policySynced === true)
    setIsEnforced(matchesUser && status.distractionActive === true)
    setIsFocusModeEnforced(matchesUser && status.focusModeActive === true)
    setIsTemporarilyUnlocked(matchesUser && status.unlockActive === true)
    if (!status.connected) {
      setStatusError('The Chrome extension did not confirm a connection.')
    } else if (!matchesUser) {
      setStatusError(status.userId
        ? 'The Chrome extension holds a policy for a different account. Synchronize this account before relying on blocking.'
        : 'The extension is reachable, but no policy is synchronized for this account yet.')
    } else if (!status.policySynced) {
      setStatusError(status.policySyncError
        || 'The extension is reachable, but its latest website policy has not been verified.')
    } else {
      setStatusError('')
    }
    return matchesUser
  }, [user])

  const enabledSites = useMemo(() => settings
    ? getEnabledDistractionSites(settings.categories, settings.custom_sites)
    : [], [settings])
  const conflicts = useMemo(() => findPolicyConflicts(
    codingEnabled || focusActive ? codingSites : [],
    enabledSites,
  ), [codingEnabled, codingSites, enabledSites, focusActive])
  const maxCustomSites = MAX_DISTRACTION_SITES

  useEffect(() => {
    let active = true
    async function loadSettings() {
      if (!supabase || !user) {
        setError('Distraction Blocker requires an authenticated Supabase account.')
        setIsLoading(false)
        return
      }

      const cached = readCachedStrictFocusPreferences(user.id)

      try {
        const [distractionResult, codingResult] = await Promise.all([
          supabase
            .from('distraction_blocker_settings')
            .select('enabled, categories, custom_sites')
            .eq('user_id', user.id)
            .maybeSingle(),
          supabase
            .from('coding_mode_settings')
            .select('enabled, permitted_sites')
            .eq('user_id', user.id)
            .maybeSingle(),
        ])
        if (distractionResult.error && !isMissingSchemaError(distractionResult.error)) {
          throw distractionResult.error
        }
        if (codingResult.error && !isMissingSchemaError(codingResult.error)) {
          throw codingResult.error
        }
        if (!active) return

        const loadedSettings = distractionResult.data
          ? {
              enabled: distractionResult.data.enabled,
              categories: validateDistractionCategories(distractionResult.data.categories),
              custom_sites: validateCustomDistractionSites(distractionResult.data.custom_sites),
            }
          : cached?.distractionBlocker ?? createStrictDefaultDistractionSettings()
        const loadedCodingSites: PermittedWebsite[] = codingResult.data
          ? validatePermittedSites(codingResult.data.permitted_sites)
          : cached?.codingMode.permitted_sites ?? [...DEFAULT_PERMITTED_SITES]
        setSettings(loadedSettings)
        setCodingEnabled(codingResult.data?.enabled ?? cached?.codingMode.enabled ?? false)
        setCodingSites(loadedCodingSites)
      } catch (loadError) {
        if (!active) return
        setSettings(cached?.distractionBlocker ?? createStrictDefaultDistractionSettings())
        setCodingSites(cached?.codingMode.permitted_sites ?? [...DEFAULT_PERMITTED_SITES])
        setError(loadError instanceof Error
          ? loadError.message
          : 'Unable to load Distraction Blocker settings.')
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void loadSettings()
    return () => {
      active = false
    }
  }, [user])

  useEffect(() => {
    if (!user || !supabase) return
    let active = true
    const refreshCodingSettings = async () => {
      const cached = readCachedStrictFocusPreferences(user.id)
      try {
        const { data, error: queryError } = await supabase
          .from('coding_mode_settings')
          .select('enabled, permitted_sites')
          .eq('user_id', user.id)
          .maybeSingle()
        if (queryError && !isMissingSchemaError(queryError)) throw queryError
        if (!active) return
        setCodingEnabled(data?.enabled ?? cached?.codingMode.enabled ?? false)
        setCodingSites(
          data
            ? validatePermittedSites(data.permitted_sites)
            : cached?.codingMode.permitted_sites ?? [...DEFAULT_PERMITTED_SITES],
        )
      } catch (refreshError) {
        if (active) setError(refreshError instanceof Error
          ? refreshError.message
          : 'Unable to refresh Coding Mode precedence settings.')
      }
    }
    window.addEventListener('coding-mode-settings-updated', refreshCodingSettings)
    return () => {
      active = false
      window.removeEventListener('coding-mode-settings-updated', refreshCodingSettings)
    }
  }, [user])

  useEffect(() => {
    if (!user || isLoading) return
    let active = true
    const refreshMetrics = async () => {
      try {
        const metrics = await getBlockedAttemptMetrics(user.id)
        if (!active) return
        setBlockedCount(metrics.count)
        setRecentEvents(metrics.recent)
      } catch (metricsError) {
        if (!active) return
        setStatusError(metricsError instanceof Error
          ? metricsError.message
          : 'Unable to load local blocked-attempt metrics.')
      }
    }
    const refresh = async () => {
      try {
        const status = await getExtensionStatus()
        if (!active) return
        const matchesUser = applyExtensionStatus(status)
        if (matchesUser || !status.userId) {
          await refreshMetrics()
        }
      } catch (refreshError) {
        if (!active) return
        setIsConnected(false)
        setIsPolicySynced(false)
        setIsEnforced(false)
        setIsFocusModeEnforced(false)
        setIsTemporarilyUnlocked(false)
        setStatusError(refreshError instanceof Error
          ? refreshError.message
          : 'Unable to synchronize Distraction Blocker status.')
      }
    }
    const handleExtensionEvent = (event: Event) => {
      const detail = (event as CustomEvent<ExtensionStatus | { error: string }>).detail
      if (!detail || !active) return
      if ('error' in detail && !('connected' in detail)) {
        void refresh()
        return
      }
      if ('connected' in detail) {
        const matchesUser = applyExtensionStatus(detail)
        if (matchesUser) void refreshMetrics()
      }
    }
    void refresh()
    window.addEventListener(EXTENSION_STATUS_EVENT, handleExtensionEvent)
    const intervalId = window.setInterval(() => void refresh(), 10000)
    return () => {
      active = false
      window.clearInterval(intervalId)
      window.removeEventListener(EXTENSION_STATUS_EVENT, handleExtensionEvent)
    }
  }, [applyExtensionStatus, isLoading, user])

  function updateSite(id: string, patch: Partial<PermittedWebsite>) {
    if (focusActive) return
    setSettings((current) => current ? ({
      ...current,
      categories: current.categories.map((category) => ({
        ...category,
        sites: category.sites.map((site) => site.id === id ? { ...site, ...patch } : site),
      })),
      custom_sites: current.custom_sites.map((site) => (
        site.id === id ? { ...site, ...patch } : site
      )),
    }) : current)
    setNotice('')
    setError('')
  }

  function addCustomSite() {
    if (!settings || focusActive) return
    try {
      const domain = normalizeWebsiteDomain(newDomain)
      if (settings.custom_sites.some((site) => site.domain === domain)
        || DEFAULT_DISTRACTION_SETTINGS.categories.some((category) => (
          category.sites.some((site) => site.domain === domain)
        ))) {
        throw new Error('That website is already available in the distraction list.')
      }
      if (settings.custom_sites.length >= maxCustomSites) {
        throw new Error(`You can add up to ${maxCustomSites} custom websites.`)
      }
      setSettings({
        ...settings,
        custom_sites: [
          ...settings.custom_sites,
          { id: crypto.randomUUID(), domain, enabled: true },
        ],
      })
      setNewDomain('')
      setNotice('')
      setError('')
    } catch (inputError) {
      setError(inputError instanceof Error ? inputError.message : 'Invalid website domain.')
    }
  }

  function removeCustomSite(id: string) {
    if (!settings || focusActive) return
    setSettings({
      ...settings,
      custom_sites: settings.custom_sites.filter((site) => site.id !== id),
    })
  }

  async function saveSettings() {
    if (!settings || !supabase || !user || focusLoading || focusActive) return
    setIsSaving(true)
    setError('')
    setStatusError('')
    setNotice('')
    try {
      const updatedSettings = {
        enabled: settings.enabled,
        categories: validateDistractionCategories(settings.categories),
        custom_sites: validateCustomDistractionSites(settings.custom_sites),
      }
      await saveStrictFocusOnboardingAndPreferences(user.id, {
        cameraConsentGranted: strictPrefs.cameraConsentGranted,
        permittedSites: codingSites,
        codingEnabled,
        distractionSettings: updatedSettings,
      })
      await refreshStrictPrefs()
      setSettings(updatedSettings)
      const status = await syncExtensionPolicy(user.id, focusActive)
      applyExtensionStatus(status)
      if (!updatedSettings.enabled) {
        setNotice('Saved. Custom distraction categories are updated; default-deny focus rules remain intact.')
      } else if (!focusActive) {
        setNotice('Saved. Blocking and distraction attempt tracking will run automatically when a focus session starts.')
      } else if (status.unlockActive) {
        setNotice('Saved. Emergency unlock is temporarily suspending website restrictions.')
      } else if (!status.focusModeActive) {
        setNotice('Saved, but Chrome did not confirm strict focus restrictions.')
      } else {
        setNotice('Saved and synchronized. Strict focus restrictions are active in Chrome.')
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save Distraction Blocker settings.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <section className="surface distraction-card" aria-labelledby="distraction-title">
      <header className="distraction-heading">
        <div className="distraction-icon"><Ban size={18} aria-hidden="true" /></div>
        <div>
          <p className="eyebrow">Distraction Categories & Attempt Log</p>
          <h2 id="distraction-title">Distraction Blocker & Telemetry</h2>
        </div>
        <span className={`extension-status ${isConnected && isPolicySynced ? 'extension-status-connected' : ''}`}>
          <span />
          {!isConnected
            ? 'Extension not connected'
            : isPolicySynced
              ? 'Policy synchronized'
              : 'Policy not confirmed'}
        </span>
      </header>

      <p className="coding-mode-description">
        During a focus session, Chrome blocks unapproved websites by default, including Instagram,
        Netflix, YouTube, and unknown sites. Only enabled Permitted Coding Websites are allowed; that
        allowlist takes precedence over this blocklist. Other browsers and desktop applications are
        not affected.
      </p>

      {focusActive && (
        <StatusMessage kind="info">
          <Lock size={14} aria-hidden="true" /> Distraction category edits are locked while a focus session is active.
        </StatusMessage>
      )}

      {extensionSyncError && (
        <StatusMessage kind="error">
          Focus policy sync failed: {extensionSyncError}
        </StatusMessage>
      )}
      {(!isConnected || !isPolicySynced
        || (focusActive && !isTemporarilyUnlocked && !isFocusModeEnforced))
        && focusActive && (
        <StatusMessage kind="error">
          A focus session is active, but Chrome has not confirmed the current focus restrictions. Keep this dashboard open and reconnect or synchronize the extension before relying on website blocking.
        </StatusMessage>
      )}

      {isLoading ? (
        <div className="loading-inline" aria-live="polite">
          <span className="spinner" />
          <span>Loading your private blocklist…</span>
        </div>
      ) : settings ? (
        <>
          <div className="distraction-stats" aria-live="polite">
            <div>
              <strong>{blockedCount}</strong>
              <span>Blocked attempts on this browser</span>
            </div>
            <div>
              <strong>{isFocusModeEnforced ? 'Active' : isTemporarilyUnlocked ? 'Temporarily unlocked' : 'Inactive'}</strong>
              <span>{focusActive ? 'Strict focus allowlist' : 'Starts automatically with a focus session'}</span>
              {settings.enabled && <small>Distraction list rule: {isEnforced ? 'active' : 'ready'}</small>}
            </div>
          </div>

          <div className="distraction-events">
            <h3>Recent blocked attempts</h3>
            {recentEvents.length ? (
              <ul>
                {recentEvents.slice(0, 10).map((event, index) => (
                  <li key={`${event.timestamp}-${event.domain}-${index}`}>
                    <strong>{event.domain}</strong>
                    <time dateTime={event.timestamp}>{formatEventTime(event.timestamp)}</time>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No blocked attempts recorded on this browser yet.</p>
            )}
          </div>

          <div className="distraction-category-list">
            {settings.categories.map((category) => (
              <fieldset className="distraction-category" key={category.id} disabled={focusActive}>
                <legend>{category.label}</legend>
                <div className="distraction-sites-grid">
                  {category.sites.map((site) => (
                    <label className="distraction-site-check" key={site.id}>
                      <input
                        type="checkbox"
                        checked={site.enabled}
                        disabled={focusActive}
                        onChange={(event) => updateSite(site.id, { enabled: event.currentTarget.checked })}
                      />
                      <span>{site.domain}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>

          <div className="coding-site-heading">
            <div>
              <h3>Custom blocked websites</h3>
              <p>Domains apply to the root and their subdomains.</p>
            </div>
            <span>{settings.custom_sites.length}/{maxCustomSites}</span>
          </div>
          <div className="coding-site-list">
            {settings.custom_sites.map((site) => (
              <div className="coding-site-row" key={site.id}>
                <input
                  className="coding-site-domain"
                  aria-label={`Custom distraction domain ${site.domain}`}
                  value={site.domain}
                  disabled={focusActive}
                  onChange={(event) => updateSite(site.id, { domain: event.currentTarget.value })}
                  onBlur={(event) => {
                    try {
                      updateSite(site.id, { domain: normalizeWebsiteDomain(event.currentTarget.value) })
                    } catch (domainError) {
                      setError(domainError instanceof Error ? domainError.message : 'Invalid website domain.')
                    }
                  }}
                />
                <label className="coding-site-enabled">
                  <input
                    type="checkbox"
                    checked={site.enabled}
                    disabled={focusActive}
                    onChange={(event) => updateSite(site.id, { enabled: event.currentTarget.checked })}
                  />
                  <span>Block</span>
                </label>
                <button
                  className="icon-button coding-site-remove"
                  type="button"
                  aria-label={`Remove ${site.domain}`}
                  disabled={focusActive}
                  onClick={() => removeCustomSite(site.id)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
          <div className="coding-site-add">
            <label className="sr-only" htmlFor="new-distraction-site">Custom website domain</label>
            <input
              id="new-distraction-site"
              value={newDomain}
              placeholder="example.com"
              disabled={focusActive}
              onChange={(event) => setNewDomain(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addCustomSite()
                }
              }}
            />
            <button
              className="button-secondary"
              type="button"
              disabled={focusActive || !newDomain.trim() || settings.custom_sites.length >= maxCustomSites}
              onClick={addCustomSite}
            >
              <Plus size={15} /> Add website
            </button>
          </div>

          {conflicts.length > 0 && (
            <StatusMessage kind="info">
              <AlertTriangle size={14} aria-hidden="true" /> {focusActive ? 'The focus allowlist' : 'Coding Mode'} takes precedence. These permitted sites will not be blocked: {conflicts.join(', ')}.
            </StatusMessage>
          )}

          <div className="coding-mode-footer">
            <button
              className="button-primary"
              type="button"
              onClick={() => void saveSettings()}
              disabled={isSaving || focusActive}
            >
              <Ban size={15} />
              {isSaving ? 'Saving…' : 'Save Distraction Categories'}
            </button>
            <span>
              {focusActive
                ? 'Active focus session locks distraction settings.'
                : isEnforced
                  ? 'Distraction rules are synchronized.'
                  : 'Ready for next focus session.'}
            </span>
          </div>
        </>
      ) : null}

      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {statusError && <StatusMessage kind="error">{statusError}</StatusMessage>}
      {notice && <StatusMessage kind="info">{notice}</StatusMessage>}
      <p className="distraction-privacy">
        Only blocked site domains and timestamps are saved locally in this Chrome extension. Page paths,
        content, and unblocked browsing are not recorded or uploaded.
      </p>
    </section>
  )
}
