import { supabase, supabaseKey, supabaseUrl, type BlockedApplicationRule } from '../lib/supabase'

export const ENFORCER_BASE_URL = 'http://127.0.0.1:49173'

export const DEFAULT_BLOCKED_APPLICATIONS: BlockedApplicationRule[] = [
  {
    id: 'app-discord',
    name: 'Discord',
    executable: 'Discord.exe',
    enabled: true,
    mode: 'enforce_block',
  },
  {
    id: 'app-steam',
    name: 'Steam',
    executable: 'steam.exe',
    enabled: true,
    mode: 'enforce_block',
  },
  {
    id: 'app-spotify',
    name: 'Spotify',
    executable: 'Spotify.exe',
    enabled: false,
    mode: 'detect_only',
  },
  {
    id: 'app-vlc',
    name: 'VLC Media Player',
    executable: 'vlc.exe',
    enabled: true,
    mode: 'enforce_block',
  },
  {
    id: 'app-whatsapp',
    name: 'WhatsApp Desktop',
    executable: 'WhatsApp.exe',
    enabled: true,
    mode: 'enforce_block',
  },
  {
    id: 'app-notepad-test',
    name: 'Notepad (Safe Verification Target)',
    executable: 'notepad.exe',
    enabled: false,
    mode: 'enforce_block',
  },
]

export const CRITICAL_PROTECTED_WINDOWS_PROCESSES = [
  'explorer.exe',
  'svchost.exe',
  'csrss.exe',
  'lsass.exe',
  'winlogon.exe',
  'services.exe',
  'dwm.exe',
  'taskhostw.exe',
  'sihost.exe',
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'node.exe',
  'Code.exe',
  'Antigravity.exe',
  'chrome.exe',
  'msedge.exe',
] as const

export interface EnforcerServiceStatus {
  ok: boolean
  serviceRunning: boolean
  serviceVersion?: string
  pid?: number
  namedPipe?: string
  httpPort?: number
  monotonicUptimeMs?: number
  activeSessionLock?: {
    sessionId: string
    userId: string
    policyVersion: number
    policyHash: string
    lockedAtIso: string
    durationSeconds: number
    remainingSeconds: number
    enforcementMode: string
    activeLayers: string[]
  } | null
  counts?: {
    monitoringEvents: number
    blockEvents: number
    healthEvents: number
    tamperEvents: number
    summaries: number
    outboxPending: number
  }
}

export interface LockSessionPayload {
  userId: string
  sessionId: string
  policyVersion?: number
  defaultDeny?: boolean
  permittedDomains: string[]
  blockedDomains: string[]
  blockedApplications: BlockedApplicationRule[]
  durationSeconds: number
  enforcementMode?: 'browser_only' | 'detect_only' | 'strict_enforced'
  extensionConnected?: boolean
}

export interface MonitoringEventInput {
  userId: string
  sessionId: string
  eventType:
    | 'owner_verified'
    | 'looking_away'
    | 'no_face'
    | 'unknown_person'
    | 'camera_unavailable'
    | 'monitoring_interrupted'
    | 'monitoring_resumed'
  policyVersion?: number
  sourceComponent?: 'mediapipe_camera' | 'dashboard_provider' | 'windows_service'
  confidenceScore?: number | null
  durationMs?: number
  metadata?: Record<string, unknown>
}

export interface BlockEventInput {
  userId: string
  sessionId: string
  eventType:
    | 'website_blocked'
    | 'website_allowed_audit'
    | 'application_detected'
    | 'application_blocked'
    | 'application_graceful_close'
  targetType: 'website' | 'application'
  targetIdentifier: string
  executablePath?: string | null
  processId?: number | null
  enforcementAction:
    | 'blocked_dnr'
    | 'blocked_browser_policy'
    | 'blocked_hosts'
    | 'detected_only'
    | 'wm_close_sent'
    | 'terminated'
    | 'disallow_run_policy'
  policyVersion?: number
  sourceComponent?: 'chrome_extension' | 'windows_service' | 'dashboard_provider'
  metadata?: Record<string, unknown>
}

export interface TamperEventInput {
  userId: string
  sessionId: string | null
  eventType:
    | 'policy_mutation_attempt'
    | 'extension_disconnected'
    | 'camera_stream_terminated'
    | 'dashboard_closed_during_session'
    | 'browser_policy_tampered'
    | 'hosts_file_tampered'
    | 'emergency_unlock_requested'
    | 'emergency_unlock_completed'
    | 'service_unexpected_restart'
  severity?: 'info' | 'warning' | 'critical'
  description: string
  policyVersion?: number
  sourceComponent?: 'windows_service' | 'chrome_extension' | 'dashboard_provider'
  metadata?: Record<string, unknown>
}

const LOCAL_SEQ_STORAGE_KEY = 'ai_coder_evidence_seq_v1'

function nextLocalSeq(sessionId: string, sourceComponent: string): number {
  try {
    const raw = window.localStorage.getItem(LOCAL_SEQ_STORAGE_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    const key = `${sessionId}:${sourceComponent}`
    const next = (map[key] || 0) + 1
    map[key] = next
    window.localStorage.setItem(LOCAL_SEQ_STORAGE_KEY, JSON.stringify(map))
    return next
  } catch {
    return Math.floor(Date.now() % 1000000)
  }
}

export async function computeBrowserPolicyHash(input: LockSessionPayload): Promise<string> {
  const canonical = {
    userId: input.userId,
    sessionId: input.sessionId,
    policyVersion: input.policyVersion ?? 1,
    defaultDeny: input.defaultDeny !== false,
    permittedDomains: [...input.permittedDomains].map((d) => d.trim().toLowerCase()).sort(),
    blockedDomains: [...input.blockedDomains].map((d) => d.trim().toLowerCase()).sort(),
    blockedApplications: [...input.blockedApplications]
      .filter((a) => a.enabled)
      .map((a) => ({
        executable: a.executable.toLowerCase(),
        mode: a.mode || 'enforce_block',
      }))
      .sort((a, b) => a.executable.localeCompare(b.executable)),
    durationSeconds: input.durationSeconds,
    enforcementMode: input.enforcementMode || 'strict_enforced',
  }
  const text = JSON.stringify(canonical)
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    const hex = Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    return `sha256:${hex}`
  }
  return `sha256:fallback-${text.length}`
}

async function callEnforcerEndpoint<T = Record<string, unknown>>(
  pathname: string,
  method: 'GET' | 'POST' = 'GET',
  body?: Record<string, unknown>,
  timeoutMs = 2000
): Promise<T | null> {
  if (typeof fetch === 'undefined') return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${ENFORCER_BASE_URL}${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-AiCoder-Protocol': 'v1',
      },
      body: method === 'POST' && body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
    clearTimeout(timer)
    const json = (await response.json()) as T
    return json
  } catch {
    clearTimeout(timer)
    return null
  }
}

export async function getWindowsEnforcerStatus(): Promise<EnforcerServiceStatus> {
  const res = await callEnforcerEndpoint<EnforcerServiceStatus>('/v1/status', 'GET', undefined, 1500)
  if (!res || !res.serviceRunning) {
    return {
      ok: false,
      serviceRunning: false,
      activeSessionLock: null,
    }
  }
  return res
}

export async function lockFocusSessionInEnforcer(payload: LockSessionPayload) {
  const policyHash = await computeBrowserPolicyHash(payload)
  const serviceRes = await callEnforcerEndpoint<{
    ok: boolean
    policyHash?: string
    policyVersion?: number
    activeEnforcementLayers?: string[]
    error?: string
  }>('/v1/session/lock', 'POST', payload as unknown as Record<string, unknown>)

  // Record agent health directly to Supabase if configured
  if (supabase) {
    const seqNo = nextLocalSeq(payload.sessionId, 'dashboard_provider')
    void supabase.from('focus_agent_health').insert({
      user_id: payload.userId,
      session_id: payload.sessionId,
      seq_no: seqNo,
      event_type: 'policy_locked',
      service_version: serviceRes?.ok ? '1.0.0-win-enforcer' : '1.0.0-browser-dnr',
      extension_connected: Boolean(payload.extensionConnected ?? true),
      active_enforcement_layers: serviceRes?.activeEnforcementLayers || ['chrome_extension_dnr'],
      monotonic_uptime_ms: Math.round(performance.now()),
      policy_version: payload.policyVersion ?? 1,
      source_component: serviceRes?.ok ? 'windows_service' : 'dashboard_provider',
      metadata: {
        policyHash: serviceRes?.policyHash || policyHash,
        windowsServiceConnected: Boolean(serviceRes?.ok),
      },
    })
  }

  return {
    serviceConnected: Boolean(serviceRes?.ok),
    policyHash: serviceRes?.policyHash || policyHash,
    policyVersion: serviceRes?.policyVersion || (payload.policyVersion ?? 1),
    activeEnforcementLayers: serviceRes?.activeEnforcementLayers || ['chrome_extension_dnr'],
  }
}

export async function recordFocusMonitoringEvidence(input: MonitoringEventInput): Promise<void> {
  await callEnforcerEndpoint('/v1/events/monitoring', 'POST', input as unknown as Record<string, unknown>, 1200)

  if (supabase) {
    const seqNo = nextLocalSeq(input.sessionId, input.sourceComponent || 'mediapipe_camera')
    void supabase.from('focus_monitoring_events').insert({
      user_id: input.userId,
      session_id: input.sessionId,
      seq_no: seqNo,
      event_type: input.eventType,
      policy_version: input.policyVersion ?? 1,
      source_component: input.sourceComponent || 'mediapipe_camera',
      confidence_score: input.confidenceScore ?? null,
      duration_ms: input.durationMs ?? 0,
      metadata: input.metadata || {},
    })
  }
}

export async function recordFocusBlockEvidence(input: BlockEventInput): Promise<void> {
  await callEnforcerEndpoint('/v1/events/block', 'POST', input as unknown as Record<string, unknown>, 1200)

  if (supabase) {
    const seqNo = nextLocalSeq(input.sessionId, input.sourceComponent || 'chrome_extension')
    void supabase.from('focus_block_events').insert({
      user_id: input.userId,
      session_id: input.sessionId,
      seq_no: seqNo,
      event_type: input.eventType,
      target_type: input.targetType,
      target_identifier: input.targetIdentifier,
      executable_path: input.executablePath ?? null,
      process_id: input.processId ?? null,
      enforcement_action: input.enforcementAction,
      policy_version: input.policyVersion ?? 1,
      source_component: input.sourceComponent || 'chrome_extension',
      metadata: input.metadata || {},
    })
  }
}

export async function recordFocusTamperEvidence(input: TamperEventInput): Promise<void> {
  await callEnforcerEndpoint('/v1/events/tamper', 'POST', input as unknown as Record<string, unknown>, 1200)

  if (supabase) {
    const seqNo = nextLocalSeq(input.sessionId || 'global', input.sourceComponent || 'dashboard_provider')
    void supabase.from('focus_tamper_events').insert({
      user_id: input.userId,
      session_id: input.sessionId,
      seq_no: seqNo,
      event_type: input.eventType,
      severity: input.severity || 'warning',
      description: input.description,
      policy_version: input.policyVersion ?? 1,
      source_component: input.sourceComponent || 'dashboard_provider',
      metadata: input.metadata || {},
    })
  }
}

export async function rejectMidSessionPolicyMutation(params: {
  userId: string
  sessionId: string
  reason: string
  attemptedChanges?: Record<string, unknown>
}) {
  const res = await callEnforcerEndpoint('/v1/session/mutate-policy', 'POST', {
    userId: params.userId,
    sessionId: params.sessionId,
    reason: params.reason,
    attemptedChanges: params.attemptedChanges || {},
    sourceComponent: 'dashboard_provider',
  })

  if (supabase) {
    const seqNo = nextLocalSeq(params.sessionId, 'dashboard_provider')
    void supabase.from('focus_tamper_events').insert({
      user_id: params.userId,
      session_id: params.sessionId,
      seq_no: seqNo,
      event_type: 'policy_mutation_attempt',
      severity: 'warning',
      description: params.reason,
      policy_version: 1,
      source_component: 'dashboard_provider',
      metadata: params.attemptedChanges || {},
    })
  }

  return res
}

export async function executeDeliberateEmergencyRecovery(params: {
  userId: string
  sessionId: string | null
  reason: string
  phraseConfirmed: boolean
  coolingOffSeconds: number
}) {
  const res = await callEnforcerEndpoint('/v1/session/deliberate-recovery', 'POST', params)

  if (supabase && params.userId) {
    const seqNo = nextLocalSeq(params.sessionId || 'global', 'dashboard_provider')
    void supabase.from('focus_tamper_events').insert({
      user_id: params.userId,
      session_id: params.sessionId,
      seq_no: seqNo,
      event_type: 'emergency_unlock_completed',
      severity: 'critical',
      description: `Deliberate emergency recovery completed: ${params.reason}`,
      policy_version: 1,
      source_component: 'dashboard_provider',
      metadata: {
        reason: params.reason,
        coolingOffSeconds: params.coolingOffSeconds,
      },
    })
  }

  return res
}

export async function completeFocusSessionInEnforcer(params: {
  userId: string
  sessionId: string
  startedAt: string
  endedAt: string
  status: 'completed' | 'abandoned'
  policyVersion: number
  policyHash: string
  policySnapshot: Record<string, unknown>
  totalDurationSeconds: number
  verifiedFocusedSeconds: number
  lookingAwaySeconds: number
  noFaceSeconds: number
  unknownPersonSeconds: number
  cameraUnavailableSeconds: number
  monitoringInterruptedSeconds: number
  websiteBlockCount: number
  applicationBlockCount: number
  tamperEventCount: number
  insufficientMonitoringData: boolean
  focusPercentage: number | null
  starRating: number | null
  enforcementLayersUsed: string[]
}) {
  let accessToken: string | undefined
  if (supabase) {
    const { data } = await supabase.auth.getSession()
    accessToken = data.session?.access_token
  }

  const serviceRes = await callEnforcerEndpoint<{
    ok: boolean
    summary?: Record<string, unknown>
    restoredLayers?: string[]
  }>('/v1/session/complete', 'POST', {
    ...params,
    supabaseUrl,
    supabaseAnonKey: supabaseKey,
    accessToken,
  })

  if (supabase) {
    void supabase.from('focus_session_summaries').upsert(
      {
        session_id: params.sessionId,
        user_id: params.userId,
        started_at: params.startedAt,
        ended_at: params.endedAt,
        status: params.status,
        policy_version: params.policyVersion,
        policy_hash: params.policyHash,
        policy_snapshot: params.policySnapshot,
        total_duration_seconds: params.totalDurationSeconds,
        verified_focused_seconds: params.verifiedFocusedSeconds,
        looking_away_seconds: params.lookingAwaySeconds,
        no_face_seconds: params.noFaceSeconds,
        unknown_person_seconds: params.unknownPersonSeconds,
        camera_unavailable_seconds: params.cameraUnavailableSeconds,
        monitoring_interrupted_seconds: params.monitoringInterruptedSeconds,
        website_block_count: params.websiteBlockCount,
        application_block_count: params.applicationBlockCount,
        tamper_event_count: params.tamperEventCount,
        insufficient_monitoring_data: params.insufficientMonitoringData,
        focus_percentage: params.focusPercentage,
        star_rating: params.starRating,
        enforcement_layers_used: params.enforcementLayersUsed,
        updated_at: params.endedAt,
      },
      { onConflict: 'session_id' }
    )
  }

  return serviceRes
}

