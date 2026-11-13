import type { NormalizedLandmark } from '@mediapipe/tasks-vision'

export type AttentionStatus = 'checking' | 'focused' | 'distracted' | 'not_detected'
export type AttentionObservation = Exclude<AttentionStatus, 'checking'>

export interface SmoothedAttentionState {
  status: AttentionStatus
  candidate: AttentionObservation | null
  candidateSince: number | null
}

export interface HeadOrientationEstimate {
  yaw: number
  pitch: number
}

export type FaceIdentityStatus =
  | 'owner_recognized'
  | 'unknown'
  | 'no_face'
  | 'unavailable'

export interface LocalFaceTemplate {
  version: 1
  descriptor: number[]
  enrolledAt: string
}

const IDENTITY_LANDMARKS = [
  33, 133, 159, 145, 362, 263, 386, 374, 1, 2, 4, 5, 6, 9, 10, 13, 14, 17,
  61, 291, 78, 308, 152, 234, 454, 127, 356, 70, 300, 105, 334, 176, 400,
]

export const FACE_DESCRIPTOR_LENGTH = IDENTITY_LANDMARKS.length * 2
export const FACE_TEMPLATE_RMS_THRESHOLD = 0.16

export const HEAD_ORIENTATION_THRESHOLDS = {
  yawDegrees: 20,
  pitchDegrees: 18,
}

export const ATTENTION_HOLD_MS = {
  focused: 400,
  distracted: 1500,
  not_detected: 500,
}

export function createLocalFaceDescriptor(
  landmarks: NormalizedLandmark[] | undefined,
): number[] | null {
  if (!landmarks?.length) return null
  const leftEye = landmarks[33]
  const rightEye = landmarks[263]
  if (!leftEye || !rightEye) return null
  const eyeSpan = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y)
  if (!Number.isFinite(eyeSpan) || eyeSpan < 0.001) return null
  const centerX = (leftEye.x + rightEye.x) / 2
  const centerY = (leftEye.y + rightEye.y) / 2
  const descriptor: number[] = []
  for (const index of IDENTITY_LANDMARKS) {
    const point = landmarks[index]
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
    descriptor.push((point.x - centerX) / eyeSpan, (point.y - centerY) / eyeSpan)
  }
  return descriptor
}

export function compareLocalFaceDescriptors(
  first: number[],
  second: number[],
): number | null {
  if (first.length === 0 || first.length !== second.length
    || first.some((value) => !Number.isFinite(value))
    || second.some((value) => !Number.isFinite(value))) {
    return null
  }
  const squaredDistance = first.reduce((sum, value, index) => (
    sum + (value - second[index]) ** 2
  ), 0)
  return Math.sqrt(squaredDistance / first.length)
}

export function estimateHeadOrientation(
  landmarks: NormalizedLandmark[] | undefined,
): HeadOrientationEstimate | null {
  if (!landmarks?.length) return null

  const leftEye = landmarks[33]
  const rightEye = landmarks[263]
  const nose = landmarks[1]
  const chin = landmarks[152]
  if (!leftEye || !rightEye || !nose || !chin) return null

  const eyeCenterX = (leftEye.x + rightEye.x) / 2
  const eyeCenterY = (leftEye.y + rightEye.y) / 2
  const eyeSpan = Math.abs(rightEye.x - leftEye.x)
  const faceHeight = Math.abs(chin.y - eyeCenterY)
  if (eyeSpan === 0 || faceHeight === 0) return null

  const yaw = Math.atan2(nose.x - eyeCenterX, eyeSpan / 2) * (180 / Math.PI)
  const nosePosition = (nose.y - eyeCenterY) / faceHeight
  const pitch = Math.atan((nosePosition - 0.45) * 2) * (180 / Math.PI)

  return { yaw, pitch }
}

export function classifyHeadOrientation(
  landmarks: NormalizedLandmark[] | undefined,
): AttentionObservation {
  if (!landmarks?.length) return 'not_detected'
  const orientation = estimateHeadOrientation(landmarks)
  if (!orientation) return 'distracted'

  return Math.abs(orientation.yaw) > HEAD_ORIENTATION_THRESHOLDS.yawDegrees
    || Math.abs(orientation.pitch) > HEAD_ORIENTATION_THRESHOLDS.pitchDegrees
    ? 'distracted'
    : 'focused'
}

export function smoothAttentionState(
  current: SmoothedAttentionState,
  observation: AttentionObservation,
  now: number,
  holdMs = ATTENTION_HOLD_MS[observation],
): SmoothedAttentionState {
  if (observation === current.status) {
    if (current.candidate === null) return current
    return { status: current.status, candidate: null, candidateSince: null }
  }

  if (current.candidate !== observation) {
    return { ...current, candidate: observation, candidateSince: now }
  }

  if (current.candidateSince !== null && now - current.candidateSince >= holdMs) {
    return { status: observation, candidate: null, candidateSince: null }
  }

  return current
}

export function formatMonitoringElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`
}

export function getCameraErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return 'The camera could not be started. Check browser permissions and try again.'
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Allow camera access in your browser settings, then try again.'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera was found. Connect a camera and try again.'
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The camera is unavailable or being used by another app. Close other camera apps and try again.'
    case 'OverconstrainedError':
      return 'The camera could not meet the requested video settings. Check the device and try again.'
    default:
      return error.message || 'The camera could not be started. Check browser permissions and try again.'
  }
}
