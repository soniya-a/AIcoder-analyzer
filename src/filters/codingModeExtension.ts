import {
  DEFAULT_PERMITTED_SITES,
  validatePermittedSites,
  type PermittedWebsite,
} from './codingMode'
import {
  DEFAULT_DISTRACTION_SETTINGS,
  getEnabledDistractionSites,
  validateCustomDistractionSites,
  validateDistractionCategories,
  type DistractionBlockerSettings,
} from './distractionBlocker'
import {
  isMissingSchemaError,
  readCachedStrictFocusPreferences,
} from './strictFocusPreferences'
import { supabase, supabaseKey, supabaseUrl } from '../lib/supabase'

export const CODING_MODE_PROTOCOL = 'ai-coder-analyzer-v1'
export const EXTENSION_STATUS_EVENT = 'ai-coder-analyzer-extension-status'
export const EXTENSION_SYNC_REQUEST_EVENT = 'ai-coder-analyzer-extension-sync-needed'
const BRIDGE_CHANNEL = 'ai-coder-analyzer-extension-bridge-v1'
const BRIDGE_TIMEOUT_MS = 20000

export interface ExtensionStatus {
  connected: boolean
  protocol?: string
  extensionId?: string | null
  policySynced?: boolean
  policySyncState?: 'synced' | 'stale' | 'error'
  policySyncError?: string | null
  enabled?: boolean
  distractionEnabled?: boolean
  distractionActive?: boolean
  focusActive?: boolean
  focusModeActive?: boolean
  unlockActive?: boolean
  unlockUntil?: number | null
  userId?: string | null
  error?: string
}

export interface BlockedAttemptEvent {
  domain: string
  timestamp: string
}

export interface BlockedAttemptMetrics extends ExtensionStatus {
  count: number
  recent: BlockedAttemptEvent[]
}

export interface CombinedExtensionPolicy {
  codingEnabled: boolean
  codingSites: PermittedWebsite[]
  distractionEnabled: boolean
  distractionSites: PermittedWebsite[]
  focusActive: boolean
}

function isExtensionStatus(value: unknown): value is ExtensionStatus {
  return typeof value === 'object'
    && value !== null
    && 'protocol' in value
    && typeof value.protocol === 'string'
    && 'connected' in value
    && typeof value.connected === 'boolean'
}

function isExtensionError(value: unknown): value is { protocol: string; error: string } {
  return typeof value === 'object'
    && value !== null
    && 'protocol' in value
    && typeof value.protocol === 'string'
    && 'error' in value
    && typeof value.error === 'string'
}

export const EXTENSION_ID_STORAGE_KEY = 'ai-coder-analyzer-extension-id'

function getTargetExtensionId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const fromEnv = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_EXTENSION_ID
    if (typeof fromEnv === 'string' && fromEnv.trim()) return fromEnv.trim()
  } catch {
    // Ignore environment read failure
  }
  try {
    const fromDoc = document.documentElement?.getAttribute('data-ai-coder-extension-id')
    if (typeof fromDoc === 'string' && fromDoc.trim()) return fromDoc.trim()
  } catch {
    // Ignore DOM attribute read failure
  }
  try {
    const fromStorage = window.localStorage?.getItem(EXTENSION_ID_STORAGE_KEY)
    if (typeof fromStorage === 'string' && fromStorage.trim()) return fromStorage.trim()
  } catch {
    // Ignore storage read failure
  }
  return null
}

export function sendExtensionMessage(
  message: unknown,
  timeoutMs = BRIDGE_TIMEOUT_MS,
): Promise<ExtensionStatus> {
  return new Promise((resolve, reject) => {
    let settled = false
    const requestId = window.crypto.randomUUID()

    const cleanup = () => {
      settled = true
      window.removeEventListener('message', onMessage)
      window.clearTimeout(timeoutId)
    }

    const handleSuccess = (extensionResponse: unknown) => {
      if (settled) return
      if (isExtensionError(extensionResponse)) {
        cleanup()
        reject(new Error(extensionResponse.error))
      } else if (!isExtensionStatus(extensionResponse)) {
        cleanup()
        reject(new Error(
          'The Chrome extension returned an invalid response. Reload the extension and this dashboard tab.',
        ))
      } else if (extensionResponse.protocol !== CODING_MODE_PROTOCOL
        || extensionResponse.connected !== true) {
        cleanup()
        reject(new Error(
          'The Chrome extension response did not match this dashboard protocol. Reload the extension from this project.',
        ))
      } else {
        if (typeof extensionResponse.extensionId === 'string' && extensionResponse.extensionId) {
          try {
            window.localStorage?.setItem(EXTENSION_ID_STORAGE_KEY, extensionResponse.extensionId)
          } catch {
            // Ignore storage write failure
          }
        }
        cleanup()
        resolve(extensionResponse)
      }
    }

    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.source !== window || event.origin !== window.location.origin) return
      const response = event.data
      if (typeof response !== 'object'
        || response === null
        || !('channel' in response)
        || response.channel !== BRIDGE_CHANNEL
        || !('direction' in response)
        || response.direction !== 'response'
        || !('id' in response)
        || response.id !== requestId
        || !('response' in response)) return

      handleSuccess(response.response)
    }

    const timeoutId = window.setTimeout(() => {
      if (settled) return
      cleanup()
      reject(new Error(
        'The Chrome extension did not respond. Confirm it is enabled in chrome://extensions, then reload this dashboard tab.',
      ))
    }, timeoutMs)

    window.addEventListener('message', onMessage)

    // Attempt direct runtime messaging if chrome.runtime.sendMessage is available and target extension ID is known
    const targetExtensionId = getTargetExtensionId()
    const chromeRuntime = (window as unknown as {
      chrome?: {
        runtime?: {
          sendMessage?: (
            extensionId: string,
            message: unknown,
            responseCallback?: (response: unknown) => void,
          ) => void
          lastError?: { message?: string }
        }
      }
    })?.chrome?.runtime
    if (typeof chromeRuntime?.sendMessage === 'function' && targetExtensionId) {
      try {
        chromeRuntime.sendMessage(targetExtensionId, message, (extResponse: unknown) => {
          if (!chromeRuntime.lastError && extResponse) {
            handleSuccess(extResponse)
          }
        })
      } catch {
        // Fall back to window.postMessage bridge
      }
    }

    window.postMessage({
      channel: BRIDGE_CHANNEL,
      direction: 'request',
      id: requestId,
      message,
    }, window.location.origin)
  })
}

export function createPolicyMessage(
  userId: string,
  accessToken: string,
  supabaseUrl: string,
  supabaseKey: string,
  policy: CombinedExtensionPolicy,
  revision: number,
) {
  return {
    protocol: CODING_MODE_PROTOCOL,
    type: 'SET_POLICY',
    userId,
    accessToken,
    supabaseUrl,
    supabaseKey,
    codingEnabled: policy.codingEnabled,
    codingSites: policy.codingSites,
    distractionEnabled: policy.distractionEnabled,
    distractionSites: policy.distractionSites,
    revision,
  }
}

let lastPolicyRevision = 0

function nextPolicyRevision(): number {
  lastPolicyRevision = Math.max(Date.now(), lastPolicyRevision + 1)
  return lastPolicyRevision
}

function requireSynchronizedPolicy(status: ExtensionStatus): ExtensionStatus {
  if (status.policySynced !== true) {
    throw new Error(status.policySyncError
      || 'The Chrome extension did not confirm that its website policy rules are synchronized.')
  }
  return status
}

function getSettingsOrDefaults(
  userId: string,
  coding: { enabled: boolean; permitted_sites: unknown } | null,
  distraction: { enabled: boolean; categories: unknown; custom_sites: unknown } | null,
): CombinedExtensionPolicy {
  const cachedPrefs = readCachedStrictFocusPreferences(userId)
  const codingSites = coding
    ? validatePermittedSites(coding.permitted_sites)
    : cachedPrefs?.codingMode.permitted_sites
      ? validatePermittedSites(cachedPrefs.codingMode.permitted_sites)
      : [...DEFAULT_PERMITTED_SITES]
  const distractionSettings: DistractionBlockerSettings = distraction
    ? {
        enabled: distraction.enabled,
        categories: Array.isArray(distraction.categories) && distraction.categories.length > 0
          ? validateDistractionCategories(distraction.categories)
          : cachedPrefs?.distractionBlocker.categories ?? DEFAULT_DISTRACTION_SETTINGS.categories,
        custom_sites: validateCustomDistractionSites(distraction.custom_sites),
      }
    : cachedPrefs?.distractionBlocker ?? DEFAULT_DISTRACTION_SETTINGS
  return {
    codingEnabled: coding?.enabled ?? cachedPrefs?.codingMode.enabled ?? false,
    codingSites,
    distractionEnabled: distractionSettings.enabled,
    distractionSites: getEnabledDistractionSites(
      distractionSettings.categories,
      distractionSettings.custom_sites,
    ).map((site) => ({ ...site, id: `distraction-${site.id}` })),
    focusActive: false,
  }
}

let policySyncQueue: Promise<void> = Promise.resolve()

function emitExtensionStatus(detail: ExtensionStatus | { error: string }) {
  if (typeof window !== 'undefined'
    && typeof window.dispatchEvent === 'function'
    && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(EXTENSION_STATUS_EVENT, { detail }))
  }
}

export function requestExtensionSync() {
  if (typeof window !== 'undefined'
    && typeof window.dispatchEvent === 'function'
    && typeof Event === 'function') {
    window.dispatchEvent(new Event(EXTENSION_SYNC_REQUEST_EVENT))
  }
}

export function syncExtensionPolicy(
  userId: string,
  focusActive: boolean,
): Promise<ExtensionStatus> {
  const run = policySyncQueue.then(async () => {
    if (!supabase || !supabaseUrl || !supabaseKey) {
      throw new Error('Supabase is not configured, so the extension cannot verify your account.')
    }
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
    if (sessionError) throw sessionError
    const session = sessionData.session
    if (!session || session.user.id !== userId) {
      throw new Error('Your sign-in expired. Sign in again before syncing browser policies.')
    }

    const [codingResult, distractionResult] = await Promise.all([
      supabase
        .from('coding_mode_settings')
        .select('enabled, permitted_sites')
        .eq('user_id', userId)
        .maybeSingle(),
      supabase
        .from('distraction_blocker_settings')
        .select('enabled, categories, custom_sites')
        .eq('user_id', userId)
        .maybeSingle(),
    ])
    if (codingResult.error && !isMissingSchemaError(codingResult.error)) throw codingResult.error
    if (distractionResult.error && !isMissingSchemaError(distractionResult.error)) throw distractionResult.error
    const policy = getSettingsOrDefaults(
      userId,
      codingResult.error ? null : codingResult.data,
      distractionResult.error ? null : distractionResult.data,
    )
    policy.focusActive = focusActive
    const message = createPolicyMessage(
      userId,
      session.access_token,
      supabaseUrl,
      supabaseKey,
      policy,
      nextPolicyRevision(),
    )
    const status = requireSynchronizedPolicy(await sendExtensionMessage(message))
    if (status.focusActive !== focusActive) {
      throw new Error(
        'The Chrome extension and Supabase disagree about whether a focus session is active. Refresh the session state before relying on website restrictions.',
      )
    }
    const focusModeShouldBeActive = status.focusActive === true && status.unlockActive !== true
    if (status.focusModeActive !== focusModeShouldBeActive) {
      throw new Error('Chrome did not confirm the expected focus-session restrictions.')
    }
    emitExtensionStatus(status)
    return status
  })
  policySyncQueue = run.then(() => undefined, (syncError: unknown) => {
    emitExtensionStatus({
      error: syncError instanceof Error ? syncError.message : 'Unable to synchronize extension policy.',
    })
  })
  return run
}

export async function clearExtensionPolicy(userId: string): Promise<ExtensionStatus | null> {
  if (!supabase || !supabaseUrl || !supabaseKey) return null
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session || data.session.user.id !== userId) return null
  const session = data.session
  let currentStatus: ExtensionStatus
  try {
    currentStatus = await getExtensionStatus()
  } catch {
    return null
  }
  if (!currentStatus.connected || currentStatus.userId !== userId) {
    return currentStatus
  }
  const clearedStatus = await sendExtensionMessage({
    protocol: CODING_MODE_PROTOCOL,
    type: 'CLEAR_POLICY',
    userId,
    accessToken: session.access_token,
    supabaseUrl,
    supabaseKey,
  }, 3000)
  emitExtensionStatus(clearedStatus)
  return clearedStatus
}

export async function getBlockedAttemptMetrics(userId: string): Promise<BlockedAttemptMetrics> {
  if (!supabase || !supabaseUrl || !supabaseKey) {
    throw new Error('Supabase is not configured, so the extension cannot verify your account.')
  }
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  const session = data.session
  if (!session || session.user.id !== userId) {
    throw new Error('Your sign-in expired. Sign in again to view local blocked-site events.')
  }
  return sendExtensionMessage({
    protocol: CODING_MODE_PROTOCOL,
    type: 'GET_METRICS',
    userId,
    accessToken: session.access_token,
    supabaseUrl,
    supabaseKey,
  }) as Promise<BlockedAttemptMetrics>
}

export async function pingExtension(): Promise<ExtensionStatus> {
  return sendExtensionMessage({
    protocol: CODING_MODE_PROTOCOL,
    type: 'PING',
  }, 2000)
}

export async function getExtensionStatus(): Promise<ExtensionStatus> {
  return sendExtensionMessage({
    protocol: CODING_MODE_PROTOCOL,
    type: 'GET_STATUS',
  }, 3000)
}

export async function startEmergencyUnlock(
  userId: string,
  durationMinutes: number,
  accessTokenOverride?: string,
): Promise<ExtensionStatus> {
  if (![5, 15, 30, 60].includes(durationMinutes)) {
    throw new Error('Choose an unlock duration of 5, 15, 30, or 60 minutes.')
  }
  if (!supabase || !supabaseUrl || !supabaseKey) {
    throw new Error('Supabase is not configured, so the extension cannot verify your account.')
  }
  let accessToken = accessTokenOverride
  if (!accessToken) {
    const { data, error } = await supabase.auth.getSession()
    if (error) throw error
    const session = data.session
    if (!session || session.user.id !== userId) {
      throw new Error('Your sign-in expired. Sign in again before unlocking browser restrictions.')
    }
    accessToken = session.access_token
  }
  const status = requireSynchronizedPolicy(await sendExtensionMessage({
    protocol: CODING_MODE_PROTOCOL,
    type: 'START_UNLOCK',
    userId,
    accessToken,
    supabaseUrl,
    supabaseKey,
    durationMinutes,
  }))
  if (!status.unlockActive || status.focusModeActive) {
    throw new Error('Chrome did not confirm that the emergency unlock is active.')
  }
  emitExtensionStatus(status)
  return status
}

export async function endEmergencyUnlock(userId: string): Promise<ExtensionStatus> {
  if (!supabase || !supabaseUrl || !supabaseKey) {
    throw new Error('Supabase is not configured, so the extension cannot verify your account.')
  }
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  const session = data.session
  if (!session || session.user.id !== userId) {
    throw new Error('Your sign-in expired. Sign in again before restoring browser restrictions.')
  }
  const status = requireSynchronizedPolicy(await sendExtensionMessage({
    protocol: CODING_MODE_PROTOCOL,
    type: 'END_UNLOCK',
    userId,
    accessToken: session.access_token,
    supabaseUrl,
    supabaseKey,
  }))
  if (status.unlockActive || status.focusModeActive !== (status.focusActive === true)) {
    throw new Error('Chrome did not confirm that the current website restrictions were restored.')
  }
  emitExtensionStatus(status)
  return status
}
