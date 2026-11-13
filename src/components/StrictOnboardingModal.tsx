import { useState } from 'react'
import {
  Ban,
  Camera,
  Code2,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react'
import {
  CENTRAL_APPROVED_DOMAINS,
  CENTRAL_BLOCKED_DOMAINS,
  CENTRAL_POLICY_VERSION,
} from '../filters/centralPolicy'
import { useFocusSession } from '../focus/FocusSessionContext'
import { StatusMessage } from './StatusMessage'

export function StrictOnboardingModal() {
  const {
    strictPrefs,
    showOnboardingModal,
    closeOnboardingModal,
    completeOnboarding,
  } = useFocusSession()

  const [cameraConsent, setCameraConsent] = useState(
    strictPrefs.onboardingCompleted ? strictPrefs.cameraConsentGranted : true,
  )
  const [agreedToTerms, setAgreedToTerms] = useState(strictPrefs.onboardingCompleted)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  if (!showOnboardingModal) return null

  async function handleSaveAgreement() {
    if (!agreedToTerms) {
      setError('Review and check the agreement box to save your Strict Focus configuration.')
      return
    }
    setIsSubmitting(true)
    setError('')
    try {
      await completeOnboarding({
        cameraConsentGranted: cameraConsent,
        permittedSites: CENTRAL_APPROVED_DOMAINS.map((domain) => ({
          id: domain.replace(/[^a-z0-9_-]/g, '-'),
          domain,
          enabled: true,
        })),
      })
    } catch (saveError) {
      setError(saveError instanceof Error
        ? saveError.message
        : 'Unable to save your Strict Focus setup. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="strict-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="strict-onboarding-title"
    >
      <div className="surface strict-modal-card">
        <header className="strict-modal-header">
          <div>
            <p className="eyebrow">Centrally Maintained Policy v{CENTRAL_POLICY_VERSION}</p>
            <h2 id="strict-onboarding-title">Strict Focus Mode Setup &amp; Agreement</h2>
          </div>
          {strictPrefs.onboardingCompleted && (
            <button
              className="button-secondary"
              type="button"
              onClick={closeOnboardingModal}
            >
              Close
            </button>
          )}
        </header>

        <p className="strict-modal-intro">
          Review how Strict Focus Mode enforces distraction-free coding across browser and operating
          system layers, and monitors screen-facing attention on your device.
        </p>

        <div className="strict-onboarding-grid">
          <section className="strict-onboarding-section">
            <h3><Code2 size={15} aria-hidden="true" /> 1. Centrally approved focus allowlist</h3>
            <p>
              Version-controlled allowlist ({CENTRAL_APPROVED_DOMAINS.length} approved domains including AI assistants, search, and developer platforms):
            </p>
            <div className="strict-site-chips">
              {CENTRAL_APPROVED_DOMAINS.slice(0, 15).map((domain) => (
                <div className="strict-site-chip" key={domain}>
                  <span style={{ color: '#10b981', fontWeight: 600 }}>✓ {domain}</span>
                </div>
              ))}
              <div className="strict-site-chip">
                <span>+ {CENTRAL_APPROVED_DOMAINS.length - 15} more approved tools</span>
              </div>
            </div>
          </section>

          <section className="strict-onboarding-section">
            <h3><Ban size={15} aria-hidden="true" /> 2. Restricted distracting websites ({CENTRAL_BLOCKED_DOMAINS.length} targets)</h3>
            <p>
              During a focus session, Chrome and Windows enforce <strong>default-deny blocking</strong>.
              YouTube (all subdomains and Shorts), Instagram, social media, entertainment, and all unknown websites are blocked:
            </p>
            <div className="strict-blocked-preview">
              <div className="strict-blocked-group">
                <strong>Streaming &amp; Shorts:</strong>{' '}
                <span>youtube.com, m.youtube.com, youtu.be, netflix.com, primevideo.com, disneyplus.com, spotify.com</span>
              </div>
              <div className="strict-blocked-group">
                <strong>Social &amp; Gaming:</strong>{' '}
                <span>instagram.com, facebook.com, threads.net, tiktok.com, snapchat.com, reddit.com, discord.com, steamcommunity.com</span>
              </div>
              <div className="strict-blocked-group">
                <strong>Shopping &amp; Unknown:</strong>{' '}
                <span>amazon.in, amazon.com, flipkart.com, and all other unapproved domains.</span>
              </div>
            </div>
          </section>

          <section className="strict-onboarding-section">
            <h3><Camera size={15} aria-hidden="true" /> 3. Automatic camera monitoring &amp; privacy</h3>
            <p>
              When camera monitoring is enabled, MediaPipe analyzes head orientation locally on this device:
            </p>
            <ul className="strict-bullet-list">
              <li><strong>GREEN (Facing screen):</strong> Face detected and screen-facing attention verified.</li>
              <li><strong>YELLOW / RED:</strong> Looking away or face out of frame.</li>
              <li><strong>Interruption safety:</strong> Stopping camera monitoring does not lift website or app blocking. Unmonitored time is never counted as focused time.</li>
            </ul>
          </section>

          <section className="strict-onboarding-section">
            <h3><LockKeyhole size={15} aria-hidden="true" /> 4. Tamper protection &amp; immutable policy</h3>
            <p>
              During active focus sessions, enforcement policies are locked immutably with SHA-256 validation.
              Ordinary users cannot modify the allowlist or disable application blocking during a session.
              Only authenticated session completion or authorized recovery can restore normal browsing.
            </p>
          </section>
        </div>

        <div className="strict-agreement-box">
          <label className="strict-agreement-label">
            <input
              type="checkbox"
              checked={cameraConsent}
              onChange={(event) => setCameraConsent(event.currentTarget.checked)}
            />
            <span>
              <strong>Enable automatic on-device camera monitoring</strong>
              <small>
                Analyze screen-facing head position locally in this browser. Video is never recorded or uploaded.
              </small>
            </span>
          </label>

          <label className="strict-agreement-label">
            <input
              type="checkbox"
              checked={agreedToTerms}
              onChange={(event) => setAgreedToTerms(event.currentTarget.checked)}
            />
            <span>
              <strong>I agree to Strict Focus Mode terms</strong>
              <small>
                I understand that during active focus sessions, all websites outside the approved allowlist
                and selected desktop applications are blocked, and unmonitored intervals are not counted as focus time.
              </small>
            </span>
          </label>
        </div>

        {error && <StatusMessage kind="error">{error}</StatusMessage>}

        <footer className="strict-modal-footer">
          <button
            className="button-primary"
            type="button"
            disabled={isSubmitting || !agreedToTerms}
            onClick={() => void handleSaveAgreement()}
          >
            <ShieldCheck size={16} />
            {isSubmitting ? 'Saving agreement…' : 'Agree & Continue'}
          </button>
        </footer>
      </div>
    </div>
  )
}
