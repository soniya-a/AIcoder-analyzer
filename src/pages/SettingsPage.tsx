import { useEffect, useState, type FormEvent } from 'react'
import { Save, Settings2, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { EmptyState } from '../components/EmptyState'
import { PageHeading } from '../components/PageHeading'
import { StatusMessage } from '../components/StatusMessage'
import { useFocusSession } from '../focus/FocusSessionContext'
import { supabase } from '../lib/supabase'

interface UserSettings {
  focus_duration_minutes: number
  short_break_minutes: number
  long_break_minutes: number
}

const settingFields: Array<{
  key: keyof UserSettings
  label: string
  min: number
  max: number
}> = [
  { key: 'focus_duration_minutes', label: 'Focus duration (minutes)', min: 5, max: 180 },
  { key: 'short_break_minutes', label: 'Short break (minutes)', min: 1, max: 60 },
  { key: 'long_break_minutes', label: 'Long break (minutes)', min: 1, max: 90 },
]

export function SettingsPage() {
  const { user } = useAuth()
  const {
    applySettings,
    strictPrefs,
    openOnboardingModal,
    timer,
    interruptedSession,
  } = useFocusSession()
  const isFocusActive = (timer?.mode === 'focus' && Boolean(timer.sessionId))
    || Boolean(interruptedSession)
  const [settings, setSettings] = useState<UserSettings | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    let active = true

    async function loadSettings() {
      if (!supabase || !user) {
        if (active) {
          setError('Settings could not be loaded because your account connection is unavailable.')
          setIsLoading(false)
        }
        return
      }

      const { data, error: queryError } = await supabase
        .from('user_settings')
        .select('focus_duration_minutes, short_break_minutes, long_break_minutes')
        .eq('user_id', user.id)
        .maybeSingle()

      if (!active) return
      if (queryError) {
        setError(`Unable to load your settings: ${queryError.message}`)
      } else if (!data) {
        setError('Your settings are not available yet. Check that the database migration has been applied.')
      } else {
        setSettings(data)
      }
      setIsLoading(false)
    }

    void loadSettings().catch((loadError: unknown) => {
      if (!active) return
      const message = loadError instanceof Error ? loadError.message : 'Unexpected error loading settings.'
      setError(message)
      setIsLoading(false)
    })

    return () => {
      active = false
    }
  }, [user])

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!settings || !supabase || !user) return

    const invalidField = settingFields.find(({ key, min, max }) => {
      const value = settings[key]
      return !Number.isInteger(value) || value < min || value > max
    })
    if (invalidField) {
      setError(`${invalidField.label} must be a whole number between ${invalidField.min} and ${invalidField.max}.`)
      return
    }

    setIsSaving(true)
    setError('')
    setSuccess('')
    try {
      const { error: saveError } = await supabase
        .from('user_settings')
        .upsert({ user_id: user.id, ...settings }, { onConflict: 'user_id' })
      if (saveError) throw saveError
      applySettings(settings)
      setSuccess('Your settings have been saved.')
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : 'Unable to save your settings.'
      setError(message)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="holo-page-container">
      <PageHeading
        eyebrow="Make it yours"
        title="Settings"
        description="Manage timer durations, Strict Focus Mode onboarding agreement, and camera preferences."
      />
      <section className="surface settings-card">
        <h2>Focus timer durations</h2>
        <p>These preferences are saved to your private account settings. They do not start a session.</p>
        {isLoading ? (
          <div className="loading-inline" aria-live="polite">
            <span className="spinner" />
            <span>Loading your settings…</span>
          </div>
        ) : settings ? (
          <form className="settings-form" onSubmit={(event) => void saveSettings(event)}>
            {settingFields.map(({ key, label, min, max }) => (
              <div className="field" key={key}>
                <label htmlFor={key}>{label}</label>
                <input
                  id={key}
                  type="number"
                  inputMode="numeric"
                  min={min}
                  max={max}
                  step={1}
                  value={settings[key]}
                  onChange={(event) => {
                    const value = event.currentTarget.valueAsNumber
                    setSettings((current) => current ? { ...current, [key]: value } : current)
                    setError('')
                    setSuccess('')
                  }}
                  required
                />
              </div>
            ))}
            <div className="form-footer">
              <button className="button-primary" type="submit" disabled={isSaving}>
                <Save size={15} />
                {isSaving ? 'Saving…' : 'Save preferences'}
              </button>
              {success && <StatusMessage kind="success">{success}</StatusMessage>}
            </div>
          </form>
        ) : (
          <EmptyState
            icon={Settings2}
            title="Settings unavailable"
            description="Your preferences could not be loaded. Check your connection and Supabase database setup, then reload this page."
          />
        )}
        {error && <StatusMessage kind="error">{error}</StatusMessage>}
      </section>

      <section className="surface settings-card">
        <h2>Strict Focus Mode Agreement & Policy</h2>
        <p>
          Your Strict Focus Mode agreement, camera monitoring consent, and website allowlist are stored
          against your authenticated account and restored automatically on every login.
        </p>
        <div className="strict-settings-summary">
          <div>
            <strong>Initial Setup & Agreement:</strong>{' '}
            {strictPrefs.onboardingCompleted
              ? `Agreed (${strictPrefs.onboardingAgreedAt ? new Date(strictPrefs.onboardingAgreedAt).toLocaleString() : 'Active'})`
              : 'Pending setup'}
          </div>
          <div>
            <strong>Automatic Camera Monitoring Consent:</strong>{' '}
            {strictPrefs.cameraConsentGranted ? 'Granted (auto-starts on login)' : 'Not granted'}
          </div>
          <div>
            <strong>Permitted Coding Websites:</strong>{' '}
            {strictPrefs.codingMode.permitted_sites.filter((s) => s.enabled).length} enabled domains
          </div>
        </div>
        <div className="form-footer">
          <button
            type="button"
            className="button-secondary"
            disabled={isFocusActive}
            onClick={openOnboardingModal}
          >
            <ShieldCheck size={15} />
            {isFocusActive ? 'Locked during active focus session' : 'Review Setup & Agreement'}
          </button>
          <Link className="button-secondary" to="/filters">
            <SlidersHorizontal size={15} />
            Website Filters & Emergency Recovery
          </Link>
        </div>
      </section>
    </div>
  )
}
