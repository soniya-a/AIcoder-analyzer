import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Camera, CameraOff, Eye, ShieldCheck } from 'lucide-react'
import type { FaceLandmarker } from '@mediapipe/tasks-vision'
import { useAuth } from '../auth/AuthContext'
import { useFocusSession } from '../focus/FocusSessionContext'
import visionWasmLoader from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import visionWasmBinary from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'
import {
  ATTENTION_HOLD_MS,
  classifyHeadOrientation,
  createLocalFaceDescriptor,
  estimateHeadOrientation,
  formatMonitoringElapsed,
  getCameraErrorMessage,
  smoothAttentionState,
  type AttentionStatus,
  type FaceIdentityStatus,
  type SmoothedAttentionState,
} from '../focus/focusMonitor'
import { addLocalMonitoringSeconds } from '../focus/localMonitoringStats'
import { recordFocusMonitoringEvidence } from '../enforcer/windowsEnforcerClient'
import { LocalIdentityPanel } from './LocalIdentityPanel'

const FACE_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'

const INITIAL_ATTENTION: SmoothedAttentionState = {
  status: 'checking',
  candidate: null,
  candidateSince: null,
}

const STATUS_COPY: Record<AttentionStatus, string> = {
  checking: 'Checking face position',
  focused: 'GREEN · Facing the screen',
  distracted: 'YELLOW · Looking away',
  not_detected: 'RED · Face not detected',
}

interface DetectionDebugState {
  isRunning: boolean
  faceDetected: boolean
  yaw: number | null
  pitch: number | null
  lastInferenceAt: number | null
}

const INITIAL_DEBUG: DetectionDebugState = {
  isRunning: false,
  faceDetected: false,
  yaw: null,
  pitch: null,
  lastInferenceAt: null,
}

function formatAngle(angle: number | null): string {
  return angle === null ? '—' : `${angle.toFixed(1)}°`
}

export function FocusMonitor() {
  const { user } = useAuth()
  const {
    timer,
    strictPrefs,
    updateCameraSnapshot,
    recordIdentityAlertEpisode,
    revokeCameraConsent,
    grantCameraConsent,
    activeTelemetry,
  } = useFocusSession()
  const focusActive = timer?.mode === 'focus' && Boolean(timer.sessionId)
  const activeSessionRef = useRef<{ focusActive: boolean; sessionId: string | null; userId: string | null }>({
    focusActive,
    sessionId: timer?.sessionId ?? null,
    userId: user?.id ?? null,
  })
  useEffect(() => {
    activeSessionRef.current = {
      focusActive,
      sessionId: timer?.sessionId ?? null,
      userId: user?.id ?? null,
    }
  }, [focusActive, timer?.sessionId, user?.id])
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const landmarkerRef = useRef<FaceLandmarker | null>(null)
  const frameRequestRef = useRef<number | null>(null)
  const generationRef = useRef(0)
  const attentionRef = useRef(INITIAL_ATTENTION)
  const lastStatsAtRef = useRef<number | null>(null)
  const autoStartAttemptedRef = useRef(false)
  const [attention, setAttention] = useState(INITIAL_ATTENTION)
  const [isStarting, setIsStarting] = useState(false)
  const [isMonitoring, setIsMonitoring] = useState(false)
  const [permissionState, setPermissionState] = useState<'prompt' | 'granted' | 'denied' | 'unavailable'>('prompt')
  const [error, setError] = useState('')
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [debug, setDebug] = useState(INITIAL_DEBUG)
  const [identityFaceDetected, setIdentityFaceDetected] = useState(false)
  const [identityDescriptor, setIdentityDescriptor] = useState<number[] | null>(null)
  const [identityStatus, setIdentityStatus] = useState<FaceIdentityStatus>('unavailable')

  const stopResources = useCallback(() => {
    generationRef.current += 1
    if (frameRequestRef.current !== null) {
      window.cancelAnimationFrame(frameRequestRef.current)
      frameRequestRef.current = null
    }
    landmarkerRef.current?.close()
    landmarkerRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.srcObject = null
    }
  }, [])

  useEffect(() => () => {
    stopResources()
    updateCameraSnapshot({
      isMonitoring: false,
      isStarting: false,
      attentionStatus: 'checking',
      identityStatus: 'unavailable',
    })
  }, [stopResources, updateCameraSnapshot])

  useEffect(() => {
    updateCameraSnapshot({
      isMonitoring,
      isStarting,
      attentionStatus: attention.status,
      identityStatus,
      permissionState,
      error,
    })
  }, [attention.status, error, identityStatus, isMonitoring, isStarting, permissionState, updateCameraSnapshot])

  useEffect(() => {
    if (focusActive && isMonitoring && identityStatus === 'unknown') {
      recordIdentityAlertEpisode()
    }
  }, [focusActive, identityStatus, isMonitoring, recordIdentityAlertEpisode])

  useEffect(() => {
    if (startedAt === null) return
    const updateElapsed = () => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000))
    updateElapsed()
    const intervalId = window.setInterval(updateElapsed, 1000)
    return () => window.clearInterval(intervalId)
  }, [startedAt])

  const stopMonitoring = useCallback(async (revokePreference = false) => {
    stopResources()
    setIsStarting(false)
    setIsMonitoring(false)
    setStartedAt(null)
    setElapsedSeconds(0)
    setAttention(INITIAL_ATTENTION)
    attentionRef.current = INITIAL_ATTENTION
    setDebug(INITIAL_DEBUG)
    setIdentityFaceDetected(false)
    setIdentityDescriptor(null)
    setIdentityStatus('unavailable')
    lastStatsAtRef.current = null
    if (activeSessionRef.current.focusActive && activeSessionRef.current.sessionId && activeSessionRef.current.userId) {
      updateCameraSnapshot({ isMonitoring: false, isInterrupted: true })
      void recordFocusMonitoringEvidence({
        userId: activeSessionRef.current.userId,
        sessionId: activeSessionRef.current.sessionId,
        eventType: 'monitoring_interrupted',
        sourceComponent: 'mediapipe_camera',
        metadata: { reason: revokePreference ? 'user_stopped_and_revoked_camera' : 'monitoring_stopped_during_session' },
      })
    }
    if (revokePreference) {
      await revokeCameraConsent().catch(() => undefined)
    }
  }, [revokeCameraConsent, stopResources, updateCameraSnapshot])

  useEffect(() => {
    if (!isMonitoring || !user) return
    lastStatsAtRef.current = Date.now()
    const intervalId = window.setInterval(() => {
      const now = Date.now()
      const previous = lastStatsAtRef.current ?? now
      const elapsed = Math.floor((now - previous) / 1000)
      if (elapsed > 0) {
        try {
          addLocalMonitoringSeconds(user.id, attentionRef.current.status, elapsed)
          lastStatsAtRef.current = previous + elapsed * 1000
        } catch (statsError) {
          setError(statsError instanceof Error
            ? `Monitoring is active, but local statistics could not be saved: ${statsError.message}`
            : 'Monitoring is active, but local statistics could not be saved.')
        }
      }
    }, 1000)
    return () => window.clearInterval(intervalId)
  }, [isMonitoring, user])

  const startMonitoring = useCallback(async (fromManualClick = false) => {
    if (isStarting || isMonitoring) return
    if (fromManualClick) {
      await grantCameraConsent().catch(() => undefined)
    }
    setError('')
    setIsStarting(true)
    attentionRef.current = INITIAL_ATTENTION
    setAttention(INITIAL_ATTENTION)
    setDebug(INITIAL_DEBUG)
    setIdentityFaceDetected(false)
    setIdentityDescriptor(null)

    if (!navigator.mediaDevices?.getUserMedia) {
      setPermissionState('unavailable')
      setError('Camera access is not available in this browser or page. Use a supported browser over HTTPS or localhost.')
      setIsStarting(false)
      return
    }

    const generation = generationRef.current + 1
    generationRef.current = generation

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      })
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      setPermissionState('granted')
      streamRef.current = stream
      stream.getVideoTracks().forEach((track) => {
        track.addEventListener('ended', () => {
          if (generation !== generationRef.current) return
          stopResources()
          setIsStarting(false)
          setIsMonitoring(false)
          setStartedAt(null)
          setElapsedSeconds(0)
          setDebug(INITIAL_DEBUG)
          setIdentityFaceDetected(false)
          setIdentityDescriptor(null)
          setIdentityStatus('unavailable')
          lastStatsAtRef.current = Date.now()
          setError('The camera disconnected. Reconnect it and start monitoring again.')
          if (activeSessionRef.current.focusActive && activeSessionRef.current.sessionId && activeSessionRef.current.userId) {
            updateCameraSnapshot({ isMonitoring: false, isInterrupted: true })
            void recordFocusMonitoringEvidence({
              userId: activeSessionRef.current.userId,
              sessionId: activeSessionRef.current.sessionId,
              eventType: 'monitoring_interrupted',
              sourceComponent: 'mediapipe_camera',
              metadata: { reason: 'camera_video_track_ended' },
            })
          }
        }, { once: true })
      })

      const video = videoRef.current
      if (!video) throw new Error('The camera preview is unavailable.')
      video.srcObject = stream
      await video.play()

      const { FaceLandmarker } = await import('@mediapipe/tasks-vision')
      const landmarker = await FaceLandmarker.createFromOptions({
        wasmLoaderPath: visionWasmLoader,
        wasmBinaryPath: visionWasmBinary,
      }, {
        baseOptions: { modelAssetPath: FACE_LANDMARKER_MODEL },
        runningMode: 'VIDEO',
        numFaces: 1,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      })
      if (generation !== generationRef.current) {
        landmarker.close()
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      landmarkerRef.current = landmarker
      const started = Date.now()
      setStartedAt(started)
      setElapsedSeconds(0)
      setIsStarting(false)
      setIsMonitoring(true)

      let lastDetectionAt = 0
      let lastDebugUpdateAt = 0
      const detectFrame = (timestamp: number) => {
        if (generation !== generationRef.current) return
        const currentVideo = videoRef.current
        const currentLandmarker = landmarkerRef.current
        if (!currentVideo || !currentLandmarker) {
          setDebug((current) => ({ ...current, isRunning: false }))
          return
        }
        if (currentVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
          && timestamp - lastDetectionAt >= 120) {
          lastDetectionAt = timestamp
          try {
            const result = currentLandmarker.detectForVideo(currentVideo, timestamp)
            const landmarks = result.faceLandmarks[0]
            const orientation = estimateHeadOrientation(landmarks)
            const observation = classifyHeadOrientation(landmarks)
            const descriptor = createLocalFaceDescriptor(landmarks)
            setIdentityFaceDetected(Boolean(landmarks?.length))
            setIdentityDescriptor(descriptor)
            const nextAttention = smoothAttentionState(
              attentionRef.current,
              observation,
              timestamp,
              ATTENTION_HOLD_MS[observation],
            )
            const classificationChanged = nextAttention !== attentionRef.current
            if (classificationChanged) {
              attentionRef.current = nextAttention
              setAttention(nextAttention)
            }
            if (timestamp - lastDebugUpdateAt >= 250 || classificationChanged) {
              lastDebugUpdateAt = timestamp
              setDebug({
                isRunning: true,
                faceDetected: Boolean(landmarks?.length),
                yaw: orientation?.yaw ?? null,
                pitch: orientation?.pitch ?? null,
                lastInferenceAt: Date.now(),
              })
            }
          } catch (detectionError) {
            if (generation === generationRef.current) {
              stopResources()
              setIsMonitoring(false)
              setStartedAt(null)
              setDebug(INITIAL_DEBUG)
              setError(`Face detection stopped: ${detectionError instanceof Error
                ? detectionError.message
                : getCameraErrorMessage(detectionError)}`)
            }
            return
          }
        }
        frameRequestRef.current = window.requestAnimationFrame(detectFrame)
      }

      frameRequestRef.current = window.requestAnimationFrame(detectFrame)
    } catch (startError) {
      if (generation === generationRef.current) {
        stopResources()
        setIsStarting(false)
        setIsMonitoring(false)
        setStartedAt(null)
        setDebug(INITIAL_DEBUG)
        if (startError instanceof Error && (startError.name === 'NotAllowedError' || startError.name === 'SecurityError')) {
          setPermissionState('denied')
        }
        setError(getCameraErrorMessage(startError))
      }
    }
  }, [grantCameraConsent, isMonitoring, isStarting, stopResources, updateCameraSnapshot])

  // Automatic camera permission check and startup after login and user consent
  useEffect(() => {
    if (!strictPrefs.onboardingCompleted || !strictPrefs.cameraConsentGranted) {
      autoStartAttemptedRef.current = false
      return
    }
    if (isMonitoring || isStarting || autoStartAttemptedRef.current) return
    autoStartAttemptedRef.current = true

    let active = true
    async function checkPermissionAndAutoStart() {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!active) return
        setPermissionState('unavailable')
        setError('Camera hardware or browser media APIs are unavailable. Monitoring is inactive.')
        return
      }
      try {
        if (typeof navigator.permissions?.query === 'function') {
          const permStatus = await navigator.permissions.query({ name: 'camera' as PermissionName })
          if (!active) return
          if (permStatus.state === 'denied') {
            setPermissionState('denied')
            setError('Browser camera permission is blocked. Allow camera access in your browser site settings to enable automatic focus monitoring.')
            return
          }
          setPermissionState(permStatus.state === 'granted' ? 'granted' : 'prompt')
        }
      } catch {
        // Browsers that do not support camera query in navigator.permissions fall through to getUserMedia
      }
      if (active) {
        void startMonitoring(false)
      }
    }

    void checkPermissionAndAutoStart()
    return () => {
      active = false
    }
  }, [isMonitoring, isStarting, startMonitoring, strictPrefs.cameraConsentGranted, strictPrefs.onboardingCompleted])

  const statusClass = attention.status === 'checking'
    ? 'monitor-status-checking'
    : `monitor-status-${attention.status}`

  return (
    <section className="surface focus-monitor" aria-label="AI webcam focus monitor">
      <header className="focus-monitor-header">
        <div>
          <p className="eyebrow">On-device camera analysis</p>
          <h2>AI focus monitor</h2>
        </div>
        <span className={`monitor-status ${isMonitoring ? statusClass : ''}`} aria-live="polite">
          <span className="monitor-status-dot" />
          {isStarting ? 'Starting camera…' : isMonitoring ? STATUS_COPY[attention.status] : 'Monitoring inactive'}
        </span>
      </header>

      {!isMonitoring && !isStarting && permissionState === 'prompt' && strictPrefs.cameraConsentGranted && !error && (
        <div className="info-banner" style={{ marginBottom: '12px' }}>
          <Camera size={16} aria-hidden="true" />
          <span>
            Browser camera permission is requested to verify screen-facing head position during focus sessions. All video processing stays on this device.
          </span>
        </div>
      )}

      {!isMonitoring && (permissionState === 'denied' || permissionState === 'unavailable') && (
        <div className="alert alert-error" role="alert" style={{ marginTop: 0, marginBottom: '12px' }}>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>Camera monitoring is inactive:</strong>{' '}
            {error || 'Browser camera permission was denied or no camera device is available. Unmonitored session time will not be counted as focused time.'}
          </span>
        </div>
      )}

      <div className={`monitor-preview${isMonitoring ? ' monitor-preview-live' : ''}`}>
        <video ref={videoRef} autoPlay muted playsInline aria-label="Live webcam preview" />
        {!isMonitoring && (
          <div className="monitor-preview-placeholder">
            {isStarting ? <span className="spinner" /> : <CameraOff size={25} />}
            <span>
              {isStarting
                ? 'Preparing your camera and on-device MediaPipe model…'
                : 'Camera monitoring is currently inactive'}
            </span>
          </div>
        )}
        {isMonitoring && (
          <span className={`monitor-live-badge ${statusClass}`}>
            <span className="monitor-status-dot" />
            {STATUS_COPY[attention.status]}
          </span>
        )}
      </div>

      <div className="monitor-controls">
        {isMonitoring || isStarting ? (
          <button
            className="button-secondary monitor-stop"
            type="button"
            onClick={() => void stopMonitoring(true)}
          >
            <CameraOff size={15} /> Stop &amp; revoke monitoring
          </button>
        ) : (
          <button
            className="button-primary"
            type="button"
            disabled={isStarting}
            onClick={() => {
              autoStartAttemptedRef.current = true
              void startMonitoring(true)
            }}
          >
            <Camera size={15} /> {isStarting ? 'Starting…' : 'Enable camera monitoring'}
          </button>
        )}
        <span className="monitor-elapsed">
          <Eye size={14} /> {formatMonitoringElapsed(elapsedSeconds)} monitored
          {focusActive && (
            <>
              {' · '}
              <strong>{formatMonitoringElapsed(activeTelemetry.focusedSeconds)}</strong> focused this session
            </>
          )}
        </span>
      </div>

      <dl className="monitor-debug" aria-label="Live detection diagnostics" aria-live="polite">
        <div><dt>Detection running</dt><dd>{debug.isRunning ? 'YES' : 'NO'}</dd></div>
        <div><dt>Face detected</dt><dd>{debug.faceDetected ? 'YES' : 'NO'}</dd></div>
        <div><dt>Yaw</dt><dd>{formatAngle(debug.yaw)}</dd></div>
        <div><dt>Pitch</dt><dd>{formatAngle(debug.pitch)}</dd></div>
        <div><dt>Classification</dt><dd>{isMonitoring ? STATUS_COPY[attention.status] : 'Detection unavailable'}</dd></div>
        <div>
          <dt>Last successful inference</dt>
          <dd>{debug.lastInferenceAt === null
            ? '—'
            : new Date(debug.lastInferenceAt).toLocaleTimeString()}</dd>
        </div>
        <div>
          <dt>Session telemetry</dt>
          <dd>
            {focusActive
              ? `${activeTelemetry.focusedSeconds}s green · ${activeTelemetry.distractedSeconds}s yellow · ${activeTelemetry.notDetectedSeconds}s red · ${activeTelemetry.unavailableSeconds}s unmonitored`
              : 'No active focus session'}
          </dd>
        </div>
      </dl>

      {user && (
        <LocalIdentityPanel
          userId={user.id}
          isMonitoring={isMonitoring}
          focusActive={focusActive}
          faceDetected={identityFaceDetected}
          descriptor={identityDescriptor}
          onIdentityStatusChange={setIdentityStatus}
        />
      )}

      {error && permissionState !== 'denied' && permissionState !== 'unavailable' && (
        <p className="monitor-error" role="alert">{error}</p>
      )}

      <div className="monitor-privacy">
        <ShieldCheck size={15} aria-hidden="true" />
        <p>
          After your initial agreement, camera monitoring starts automatically when browser permission is granted.
          Video and landmarks are processed locally in this browser and are never uploaded or saved.
          The estimate reflects screen-facing head position, not mental focus or biometric identity.
        </p>
      </div>
    </section>
  )
}
