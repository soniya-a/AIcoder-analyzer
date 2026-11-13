import { useEffect, useState } from 'react'
import { AlertTriangle, Fingerprint, Trash2 } from 'lucide-react'
import {
  compareLocalFaceDescriptors,
  FACE_DESCRIPTOR_LENGTH,
  FACE_TEMPLATE_RMS_THRESHOLD,
  type FaceIdentityStatus,
  type LocalFaceTemplate,
} from '../focus/focusMonitor'
import { StatusMessage } from './StatusMessage'

interface LocalIdentityPanelProps {
  userId: string
  isMonitoring: boolean
  focusActive: boolean
  faceDetected: boolean
  descriptor: number[] | null
  onIdentityStatusChange?: (status: FaceIdentityStatus) => void
}

function templateKey(userId: string) {
  return `ai-coder-analyzer:face-template:v1:${userId}`
}

function parseTemplate(value: unknown): LocalFaceTemplate {
  if (!value || typeof value !== 'object') throw new Error('The saved local face template is invalid.')
  const template = value as Record<string, unknown>
  if (template.version !== 1
    || !Array.isArray(template.descriptor)
    || template.descriptor.length !== FACE_DESCRIPTOR_LENGTH
    || !template.descriptor.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
    || typeof template.enrolledAt !== 'string'
    || Number.isNaN(Date.parse(template.enrolledAt))) {
    throw new Error('The saved local face template is invalid.')
  }
  return {
    version: 1,
    descriptor: template.descriptor.map((entry) => Number(entry)),
    enrolledAt: template.enrolledAt,
  }
}

export function LocalIdentityPanel({
  userId,
  isMonitoring,
  focusActive,
  faceDetected,
  descriptor,
  onIdentityStatusChange,
}: LocalIdentityPanelProps) {
  const [template, setTemplate] = useState<LocalFaceTemplate | null>(null)
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    try {
      const raw = localStorage.getItem(templateKey(userId))
      const nextTemplate = raw ? parseTemplate(JSON.parse(raw)) : null
      queueMicrotask(() => {
        if (!active) return
        setTemplate(nextTemplate)
        setError('')
      })
    } catch (loadError) {
      queueMicrotask(() => {
        if (!active) return
        setError(loadError instanceof Error ? loadError.message : 'Unable to load the local face template.')
        setTemplate(null)
      })
    }
    return () => { active = false }
  }, [userId])

  let identityStatus: FaceIdentityStatus = 'unavailable'
  if (isMonitoring && !faceDetected) identityStatus = 'no_face'
  else if (isMonitoring && faceDetected && template && descriptor) {
    const difference = compareLocalFaceDescriptors(template.descriptor, descriptor)
    identityStatus = difference !== null && difference <= FACE_TEMPLATE_RMS_THRESHOLD
      ? 'owner_recognized'
      : 'unknown'
  }

  useEffect(() => {
    onIdentityStatusChange?.(identityStatus)
  }, [identityStatus, onIdentityStatusChange])

  const statusText: Record<FaceIdentityStatus, string> = {
    owner_recognized: 'Owner recognized (local estimate)',
    unknown: 'Unknown person — face does not match the saved template',
    no_face: 'No face detected',
    unavailable: template
      ? 'Identity check unavailable until camera detection is running'
      : 'No local face template enrolled',
  }

  function enroll() {
    if (!consent || !descriptor || !faceDetected) return
    try {
      const nextTemplate: LocalFaceTemplate = {
        version: 1,
        descriptor,
        enrolledAt: new Date().toISOString(),
      }
      localStorage.setItem(templateKey(userId), JSON.stringify(nextTemplate))
      setTemplate(nextTemplate)
      setConsent(false)
      setError('')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save the local face template.')
    }
  }

  function deleteTemplate() {
    try {
      localStorage.removeItem(templateKey(userId))
      setTemplate(null)
      setConsent(false)
      setError('')
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Unable to delete the local face template.')
    }
  }

  return (
    <section className="identity-panel" aria-label="Optional local identity warning">
      <div className="identity-panel-heading">
        <div>
          <p className="eyebrow">Optional · this browser only</p>
          <h3><Fingerprint size={16} aria-hidden="true" /> Identity &amp; intruder warning</h3>
        </div>
        <span className={`identity-state identity-state-${identityStatus}`} role="status">
          {statusText[identityStatus]}
        </span>
      </div>

      {focusActive && identityStatus === 'unknown' && (
        <StatusMessage kind="error">
          <AlertTriangle size={15} aria-hidden="true" />
          An unfamiliar face estimate was detected during this focus session. This is a local warning, not an account security alert.
        </StatusMessage>
      )}

      <label className="identity-consent">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.currentTarget.checked)}
        />
        <span>
          {template
            ? 'I consent to replacing my local face template.'
            : 'I consent to saving a local geometric face template in this browser for an optional warning.'}
          {' '}It is not uploaded and is not used to sign in.
        </span>
      </label>
      <div className="identity-template-actions">
        {template && <span>Enrolled locally on {new Date(template.enrolledAt).toLocaleDateString()}.</span>}
        <button
          className="button-secondary"
          type="button"
          disabled={!consent || !isMonitoring || !faceDetected || !descriptor}
          onClick={enroll}
        >
          <Fingerprint size={14} /> {template ? 'Re-enroll current face' : 'Enroll current face'}
        </button>
        {template && (
          <button
            className="button-secondary"
            type="button"
            onClick={deleteTemplate}
          >
            <Trash2 size={14} /> Delete enrollment
          </button>
        )}
      </div>

      <p className="identity-limitation">
        Experimental landmark comparison is not a robust biometric recognition system. Lighting, pose, and camera changes can cause false warnings or missed matches. No footage is stored. Deleting enrollment removes the browser-local template.
      </p>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
    </section>
  )
}
