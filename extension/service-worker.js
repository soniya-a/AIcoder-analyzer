import {
  buildCombinedPolicyRules,
  CODING_MODE_RULE_ID,
  domainMatches,
  DISTRACTION_BLOCKER_RULE_ID,
  FOCUS_SESSION_RULE_ID,
  MAX_DISTRACTION_SITES,
  MAX_PERMITTED_SITES,
  normalizeDomain,
  PROTECTED_DOMAINS,
} from './policy.js'

const POLICY_STORAGE_KEY = 'codingModePolicy'
const BLOCKED_ATTEMPTS_STORAGE_KEY = 'distractionBlockedAttempts'
const UNLOCK_ALARM_NAME = 'emergency-unlock-expiry'
const PROTOCOL = 'ai-coder-analyzer-v1'
const MAX_RECENT_EVENTS = 50
const POLICY_SYNC_MAX_AGE_MS = 900000
const DASHBOARD_HOSTS = new Set(['localhost', '127.0.0.1'])
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function isAllowedDashboardSender(sender) {
  const rawUrl = sender?.url || (sender?.origin ? `${sender.origin}/` : null)
  if (!rawUrl || typeof rawUrl !== 'string') return false
  try {
    const url = new URL(rawUrl)
    const localDevOrigin = url.protocol === 'http:'
      && DASHBOARD_HOSTS.has(url.hostname)
      && url.port === '5173'
    const localSecureOrigin = url.protocol === 'https:'
      && url.hostname === 'localhost'
      && url.port === ''
    const renderOrigin = url.protocol === 'https:'
      && (url.hostname === 'aicoder-analyzer.onrender.com'
        || url.hostname === 'ai-coder-analyzer.onrender.com'
        || url.hostname.endsWith('.onrender.com'))
      && (url.port === '' || url.port === '443')
    return localDevOrigin || localSecureOrigin || renderOrigin
  } catch {
    return false
  }
}

function validateSupabaseUrl(value) {
  const url = new URL(value)
  const validCloudHost = url.protocol === 'https:'
    && /^[a-z0-9-]+\.supabase\.co$/i.test(url.hostname)
  const validLocalHost = url.protocol === 'http:'
    && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((!validCloudHost && !validLocalHost) || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Unsupported Supabase endpoint.')
  }
  return url.origin
}

async function verifyUser(message) {
  if (typeof message.userId !== 'string'
    || !USER_ID_PATTERN.test(message.userId)
    || typeof message.accessToken !== 'string'
    || message.accessToken.length < 20
    || message.accessToken.length > 8192
    || typeof message.supabaseKey !== 'string'
    || message.supabaseKey.length < 10
    || message.supabaseKey.length > 500) {
    throw new Error('Invalid authenticated account details.')
  }

  const endpoint = validateSupabaseUrl(message.supabaseUrl)
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch(`${endpoint}/auth/v1/user`, {
      headers: {
        apikey: message.supabaseKey,
        Authorization: `Bearer ${message.accessToken}`,
      },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error('Supabase could not verify the signed-in user.')
    const account = await response.json()
    if (account.id !== message.userId) {
      throw new Error('The signed-in account does not match this Coding Mode policy.')
    }
    const serverDateHeader = typeof response.headers?.get === 'function'
      ? response.headers.get('date')
      : null
    const parsedServerDate = serverDateHeader ? Date.parse(serverDateHeader) : Number.NaN
    return {
      endpoint,
      serverNowMs: Number.isFinite(parsedServerDate) ? parsedServerDate : Date.now(),
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

async function hasActiveFocusSession(message, endpoint) {
  const query = new URLSearchParams({
    select: 'id',
    user_id: `eq.${message.userId}`,
    status: 'eq.in_progress',
    limit: '2',
  })
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch(`${endpoint}/rest/v1/focus_sessions?${query}`, {
      headers: {
        apikey: message.supabaseKey,
        Authorization: `Bearer ${message.accessToken}`,
      },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error('Supabase could not verify the active focus session.')
    const sessions = await response.json()
    if (!Array.isArray(sessions) || sessions.length > 1
      || sessions.some((session) => !session || typeof session.id !== 'string')) {
      throw new Error('Supabase returned an invalid active focus-session record.')
    }
    return sessions.length === 1
  } finally {
    clearTimeout(timeoutId)
  }
}

async function hasActiveFocusSessionOrFailClosed(
  message,
  endpoint,
  dashboardDomain,
  candidatePolicy,
) {
  try {
    return await hasActiveFocusSession(message, endpoint)
  } catch (error) {
    const { [POLICY_STORAGE_KEY]: storedPolicy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
    const previousPolicy = storedPolicy?.userId === message.userId ? storedPolicy : null
    const failClosedPolicy = {
      ...(previousPolicy ?? candidatePolicy ?? {}),
      userId: message.userId,
      codingEnabled: previousPolicy?.codingEnabled ?? candidatePolicy?.codingEnabled ?? false,
      codingDomains: previousPolicy?.codingDomains ?? candidatePolicy?.codingDomains ?? [],
      distractionEnabled: previousPolicy?.distractionEnabled ?? candidatePolicy?.distractionEnabled ?? false,
      distractionDomains: previousPolicy?.distractionDomains ?? candidatePolicy?.distractionDomains ?? [],
      focusActive: true,
      dashboardDomain: dashboardDomain
        ? normalizeDomain(dashboardDomain)
        : previousPolicy?.dashboardDomain ?? 'localhost',
      supabaseDomain: normalizeDomain(new URL(endpoint).hostname),
      policySyncedAt: null,
      policySyncError: error instanceof Error
        ? error.message
        : 'Supabase could not verify the active focus session.',
    }
    if (previousPolicy && Number.isSafeInteger(previousPolicy.unlockUntil)
      && previousPolicy.unlockUntil > Date.now()) {
      failClosedPolicy.unlockUntil = previousPolicy.unlockUntil
    }
    await syncDynamicRules(failClosedPolicy)
    await chrome.storage.local.set({ [POLICY_STORAGE_KEY]: failClosedPolicy })
    throw error
  }
}

function isRecentlyPasswordAuthenticated(accessToken, referenceNowMs = Date.now()) {
  try {
    const encodedPayload = accessToken.split('.')[1]
    if (!encodedPayload) return false
    const base64 = encodedPayload.replace(/-/g, '+').replace(/_/g, '/')
    const paddedBase64 = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
    const bytes = Uint8Array.from(atob(paddedBase64), (character) => character.charCodeAt(0))
    const claims = JSON.parse(new TextDecoder().decode(bytes))
    const now = Number.isFinite(referenceNowMs) ? referenceNowMs : Date.now()
    const maxFutureSkewMs = 10000
    const issuedAt = Number(claims.iat) * 1000
    const recentPasswordMethod = Array.isArray(claims.amr)
      && claims.amr.some((method) => {
        if (method?.method !== 'password') return false
        const rawTimestamp = method.timestamp
        const timestamp = typeof rawTimestamp === 'number'
          ? rawTimestamp * 1000
          : Date.parse(rawTimestamp)
        return Number.isFinite(timestamp)
          && timestamp <= now + maxFutureSkewMs
          && now - timestamp <= 60000
      })
    return Number.isFinite(issuedAt)
      && issuedAt <= now + maxFutureSkewMs
      && now - issuedAt <= 60000
      && recentPasswordMethod
  } catch {
    return false
  }
}

function sameStringList(actual, expected) {
  const actualList = Array.isArray(actual) ? [...actual].sort() : []
  const expectedList = Array.isArray(expected) ? [...expected].sort() : []
  return actualList.length === expectedList.length
    && actualList.every((value, index) => value === expectedList[index])
}

function dynamicRulesMatch(actual, expected) {
  if (!actual || !expected) return false
  if (actual.id !== expected.id || actual.priority !== expected.priority) return false
  if (actual.action?.type !== expected.action?.type) return false
  const actualCondition = actual.condition ?? {}
  const expectedCondition = expected.condition ?? {}
  return (actualCondition.urlFilter ?? undefined) === (expectedCondition.urlFilter ?? undefined)
    && (actualCondition.regexFilter ?? undefined) === (expectedCondition.regexFilter ?? undefined)
    && sameStringList(actualCondition.requestDomains, expectedCondition.requestDomains)
    && sameStringList(actualCondition.excludedRequestDomains, expectedCondition.excludedRequestDomains)
    && sameStringList(actualCondition.resourceTypes, expectedCondition.resourceTypes)
    && !actualCondition.excludedDomains?.length
    && !actualCondition.domains?.length
    && !actualCondition.initiatorDomains?.length
    && !actualCondition.excludedInitiatorDomains?.length
}

function areManagedRulesSynchronized(policy, activeRules) {
  const isTemporarilyUnlocked = Number.isSafeInteger(policy.unlockUntil)
    && policy.unlockUntil > Date.now()
  const expectedRules = buildCombinedPolicyRules(isTemporarilyUnlocked
    ? { ...policy, codingEnabled: false, distractionEnabled: false, focusActive: false }
    : policy)
  const managedIds = new Set([
    CODING_MODE_RULE_ID,
    DISTRACTION_BLOCKER_RULE_ID,
    FOCUS_SESSION_RULE_ID,
  ])
  const actualRules = activeRules.filter((rule) => managedIds.has(rule.id))
  return actualRules.length === expectedRules.length
    && expectedRules.every((expected) => actualRules.some((actual) => (
      dynamicRulesMatch(actual, expected)
    )))
}

async function syncDynamicRules(policy) {
  const isTemporarilyUnlocked = Number.isSafeInteger(policy.unlockUntil)
    && policy.unlockUntil > Date.now()
  const desiredRules = buildCombinedPolicyRules(isTemporarilyUnlocked
    ? { ...policy, codingEnabled: false, distractionEnabled: false, focusActive: false }
    : policy)
  const existingRules = await chrome.declarativeNetRequest.getDynamicRules()
  const managedIds = new Set([
    CODING_MODE_RULE_ID,
    DISTRACTION_BLOCKER_RULE_ID,
    FOCUS_SESSION_RULE_ID,
  ])
  const existingById = new Map(
    existingRules.filter((rule) => managedIds.has(rule.id)).map((rule) => [rule.id, rule]),
  )
  const desiredById = new Map(desiredRules.map((rule) => [rule.id, rule]))
  const removeRuleIds = []
  const addRules = []

  for (const [ruleId, existing] of existingById) {
    const desired = desiredById.get(ruleId)
    if (!desired || !dynamicRulesMatch(existing, desired)) {
      removeRuleIds.push(ruleId)
    }
  }
  for (const [ruleId, desired] of desiredById) {
    if (!existingById.has(ruleId) || !dynamicRulesMatch(existingById.get(ruleId), desired)) {
      addRules.push(desired)
    }
  }
  if (removeRuleIds.length > 0 || addRules.length > 0) {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules })
  }
  const synchronizedRules = await chrome.declarativeNetRequest.getDynamicRules()
  if (!areManagedRulesSynchronized(policy, synchronizedRules)) {
    throw new Error('Chrome did not confirm the requested website policy rules.')
  }
}

let policyQueue = Promise.resolve()
function enqueuePolicyTask(task) {
  const run = policyQueue.then(task, task)
  policyQueue = run.then(() => undefined, () => undefined)
  return run
}

async function clearStoredPolicy() {
  if (typeof chrome.storage.local.remove === 'function') {
    await chrome.storage.local.remove(POLICY_STORAGE_KEY)
  } else {
    await chrome.storage.local.set({ [POLICY_STORAGE_KEY]: null })
  }
}

async function applyPolicy(policy) {
  const { [POLICY_STORAGE_KEY]: previousPolicy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
  const nextPolicy = { ...policy }
  if (Object.hasOwn(nextPolicy, 'unlockUntil') && nextPolicy.unlockUntil === null) {
    delete nextPolicy.unlockUntil
  } else if (!Object.hasOwn(nextPolicy, 'unlockUntil')
    && previousPolicy?.userId === nextPolicy.userId
    && Number.isSafeInteger(previousPolicy.unlockUntil)
    && previousPolicy.unlockUntil > Date.now()) {
    nextPolicy.unlockUntil = previousPolicy.unlockUntil
  }
  await syncDynamicRules(nextPolicy)
  nextPolicy.policySyncError = null
  nextPolicy.policySyncedAt = Date.now()
  const { [BLOCKED_ATTEMPTS_STORAGE_KEY]: existingMetrics } = await chrome.storage.local.get(
    BLOCKED_ATTEMPTS_STORAGE_KEY,
  )
  const metrics = existingMetrics?.userId === nextPolicy.userId
    ? existingMetrics
    : { userId: nextPolicy.userId, count: 0, recent: [] }
  await chrome.storage.local.set({
    [POLICY_STORAGE_KEY]: nextPolicy,
    [BLOCKED_ATTEMPTS_STORAGE_KEY]: metrics,
  })
  if (Number.isSafeInteger(nextPolicy.unlockUntil) && nextPolicy.unlockUntil > Date.now()) {
    chrome.alarms.create(UNLOCK_ALARM_NAME, { when: nextPolicy.unlockUntil })
  } else {
    await chrome.alarms.clear(UNLOCK_ALARM_NAME)
  }
  return nextPolicy
}

async function readStatusSnapshot() {
  const { [POLICY_STORAGE_KEY]: policy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
  const activeRules = await chrome.declarativeNetRequest.getDynamicRules()
  const activeRuleIds = new Set(activeRules.map((rule) => rule.id))
  const isFresh = Number.isSafeInteger(policy?.policySyncedAt)
    && Date.now() - policy.policySyncedAt >= 0
    && Date.now() - policy.policySyncedAt <= POLICY_SYNC_MAX_AGE_MS
  const policySynced = Boolean(policy)
    && !policy.policySyncError
    && isFresh
    && areManagedRulesSynchronized(policy, activeRules)
  return {
    protocol: PROTOCOL,
    connected: true,
    extensionId: chrome.runtime?.id ?? null,
    policySynced,
    policySyncState: policySynced ? 'synced' : policy?.policySyncError ? 'error' : 'stale',
    policySyncError: policy?.policySyncError ?? null,
    enabled: activeRuleIds.has(CODING_MODE_RULE_ID),
    distractionEnabled: policy?.distractionEnabled === true,
    focusActive: policy?.focusActive === true,
    focusModeActive: activeRuleIds.has(FOCUS_SESSION_RULE_ID),
    distractionActive: activeRuleIds.has(DISTRACTION_BLOCKER_RULE_ID),
    unlockUntil: Number.isSafeInteger(policy?.unlockUntil) ? policy.unlockUntil : null,
    unlockActive: Number.isSafeInteger(policy?.unlockUntil) && policy.unlockUntil > Date.now(),
    userId: typeof policy?.userId === 'string' ? policy.userId : null,
  }
}

async function readStatus() {
  return enqueuePolicyTask(async () => {
    await restoreAfterUnlockExpiryInternal()
    return readStatusSnapshot()
  })
}

async function restorePolicyInternal() {
  try {
    const { [POLICY_STORAGE_KEY]: storedPolicy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
    if (!storedPolicy) {
      await syncDynamicRules({
        codingEnabled: false,
        codingDomains: [],
        distractionEnabled: false,
        distractionDomains: [],
        focusActive: false,
        dashboardDomain: 'localhost',
        supabaseDomain: 'localhost',
      })
      return
    }
    const policy = typeof storedPolicy.codingEnabled === 'boolean'
      ? storedPolicy
      : typeof storedPolicy.enabled === 'boolean' && Array.isArray(storedPolicy.domains)
        ? {
            userId: storedPolicy.userId,
            revision: Date.now(),
            codingEnabled: storedPolicy.enabled,
            codingDomains: storedPolicy.domains,
            distractionEnabled: false,
            distractionDomains: [],
            focusActive: false,
            dashboardDomain: 'localhost',
          }
        : storedPolicy
    if (typeof policy.userId !== 'string'
      || !USER_ID_PATTERN.test(policy.userId)
      || !Array.isArray(policy.codingDomains)
      || !Array.isArray(policy.distractionDomains)
      || policy.codingDomains.length > MAX_PERMITTED_SITES
      || policy.distractionDomains.length > MAX_DISTRACTION_SITES
      || typeof policy.codingEnabled !== 'boolean'
      || typeof policy.distractionEnabled !== 'boolean'
      || typeof policy.focusActive !== 'boolean') {
      throw new Error('The saved Coding Mode policy is invalid.')
    }
    const restoredPolicy = {
      ...policy,
      codingDomains: policy.codingDomains.map(normalizeDomain),
      distractionDomains: policy.distractionDomains.map(normalizeDomain),
      dashboardDomain: normalizeDomain(policy.dashboardDomain),
      supabaseDomain: policy.supabaseDomain
        ? normalizeDomain(policy.supabaseDomain)
        : 'localhost',
      policySyncedAt: null,
      policySyncError: null,
    }
    if (restoredPolicy.unlockUntil !== undefined
      && (!Number.isSafeInteger(restoredPolicy.unlockUntil) || restoredPolicy.unlockUntil <= Date.now())) {
      delete restoredPolicy.unlockUntil
    }
    if (Number.isSafeInteger(restoredPolicy.unlockUntil)) {
      chrome.alarms.create(UNLOCK_ALARM_NAME, { when: restoredPolicy.unlockUntil })
    } else {
      await chrome.alarms.clear(UNLOCK_ALARM_NAME)
    }
    await syncDynamicRules(restoredPolicy)
    if (policy !== storedPolicy || restoredPolicy.unlockUntil !== storedPolicy.unlockUntil
      || restoredPolicy.policySyncedAt !== storedPolicy.policySyncedAt
      || restoredPolicy.supabaseDomain !== storedPolicy.supabaseDomain) {
      await chrome.storage.local.set({ [POLICY_STORAGE_KEY]: restoredPolicy })
    }
  } catch (error) {
    console.error('Unable to restore the saved Coding Mode rule:', error)
    const { [POLICY_STORAGE_KEY]: policy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
    if (policy) {
      await chrome.storage.local.set({
        [POLICY_STORAGE_KEY]: {
          ...policy,
          policySyncedAt: null,
          policySyncError: error instanceof Error ? error.message : 'Unable to restore the saved policy.',
        },
      })
    }
    try {
      await syncDynamicRules({
        codingEnabled: false,
        codingDomains: [],
        distractionEnabled: false,
        distractionDomains: [],
        focusActive: false,
        dashboardDomain: 'localhost',
        supabaseDomain: 'localhost',
      })
    } catch (cleanupError) {
      console.error('Unable to remove the invalid Coding Mode rule:', cleanupError)
    }
  }
}

async function injectContentScriptIntoDashboardTabs() {
  if (typeof chrome.tabs?.query !== 'function' || typeof chrome.scripting?.executeScript !== 'function') {
    return
  }
  try {
    const tabs = await chrome.tabs.query({
      url: [
        'http://localhost/*',
        'http://127.0.0.1/*',
        'https://localhost/*',
        'https://aicoder-analyzer.onrender.com/*',
        'https://ai-coder-analyzer.onrender.com/*',
        'https://*.onrender.com/*',
      ],
    })
    for (const tab of tabs) {
      if (typeof tab?.id === 'number') {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content-script.js'],
        }).catch(() => undefined)
      }
    }
  } catch {
    // Ignore tab query errors in restricted environments
  }
}

function restorePolicy() {
  void injectContentScriptIntoDashboardTabs()
  return enqueuePolicyTask(restorePolicyInternal)
}

chrome.runtime.onInstalled.addListener(() => void restorePolicy())
chrome.runtime.onStartup.addListener(() => void restorePolicy())

async function restoreAfterUnlockExpiryInternal() {
  const { [POLICY_STORAGE_KEY]: policy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
  if (!Number.isSafeInteger(policy?.unlockUntil)) return
  if (policy.unlockUntil > Date.now()) {
    chrome.alarms.create(UNLOCK_ALARM_NAME, { when: policy.unlockUntil })
    return
  }
  const restoredPolicy = { ...policy }
  delete restoredPolicy.unlockUntil
  restoredPolicy.policySyncedAt = null
  restoredPolicy.policySyncError = 'Focus-session state must be verified by the signed-in dashboard.'
  await chrome.storage.local.set({ [POLICY_STORAGE_KEY]: restoredPolicy })
  await chrome.alarms.clear(UNLOCK_ALARM_NAME)
  await syncDynamicRules(restoredPolicy)
}

function restoreAfterUnlockExpiry() {
  return enqueuePolicyTask(restoreAfterUnlockExpiryInternal)
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UNLOCK_ALARM_NAME) {
    void restoreAfterUnlockExpiry().catch((error) => {
      console.error('Unable to restore browser restrictions after emergency unlock:', error)
    })
  }
})

let eventWriteQueue = Promise.resolve()
chrome.webNavigation.onErrorOccurred.addListener((details) => {
  if (details.error !== 'net::ERR_BLOCKED_BY_CLIENT') return
  if (typeof details.frameId === 'number' && details.frameId !== 0) return
  eventWriteQueue = eventWriteQueue.then(async () => {
    await restoreAfterUnlockExpiry()
    const { [POLICY_STORAGE_KEY]: policy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
    if (!policy?.focusActive
      || (Number.isSafeInteger(policy.unlockUntil) && policy.unlockUntil > Date.now())) return
    const hostname = new URL(details.url).hostname.toLowerCase()
    if (policy.distractionEnabled && Array.isArray(policy.distractionDomains) && policy.distractionDomains.length > 0) {
      if (!policy.distractionDomains.some((domain) => domainMatches(hostname, domain))) return
    }
    if (PROTECTED_DOMAINS.some((domain) => domainMatches(hostname, domain))
      || (policy.dashboardDomain && domainMatches(hostname, policy.dashboardDomain))
      || (policy.supabaseDomain && domainMatches(hostname, policy.supabaseDomain))) return
    if ((policy.codingEnabled || policy.focusActive)
      && policy.codingDomains.some((domain) => domainMatches(hostname, domain))) return

    const { [BLOCKED_ATTEMPTS_STORAGE_KEY]: current } = await chrome.storage.local.get(
      BLOCKED_ATTEMPTS_STORAGE_KEY,
    )
    if (current?.userId !== policy.userId) return
    const event = {
      domain: hostname,
      timestamp: new Date(details.timeStamp || Date.now()).toISOString(),
    }
    const recent = [event, ...(Array.isArray(current.recent) ? current.recent : [])]
      .slice(0, MAX_RECENT_EVENTS)
    await chrome.storage.local.set({
      [BLOCKED_ATTEMPTS_STORAGE_KEY]: {
        userId: policy.userId,
        count: (Number.isSafeInteger(current.count) ? current.count : 0) + 1,
        recent,
      },
    })
  }).catch((error) => {
    console.error('Unable to record a blocked distraction navigation:', error)
  })
})

function handleDashboardMessage(message, sender, sendResponse, fromContentScript) {
  if (!sender || (fromContentScript && sender.id !== chrome.runtime.id)
    || !isAllowedDashboardSender(sender)
    || !message
    || typeof message !== 'object') {
    sendResponse({ protocol: PROTOCOL, error: 'Untrusted dashboard origin.' })
    return false
  }

  if (message.protocol !== PROTOCOL) {
    sendResponse({ protocol: PROTOCOL, error: 'Unsupported Coding Mode protocol.' })
    return false
  }

  if (message.type === 'PING' || message.type === 'PING_EXTENSION') {
    sendResponse({
      protocol: PROTOCOL,
      connected: true,
      extensionId: chrome.runtime?.id ?? null,
    })
    return false
  }

  if (message.type === 'GET_STATUS') {
    void readStatus().then(sendResponse).catch((error) => {
      sendResponse({
        protocol: PROTOCOL,
        error: error instanceof Error ? error.message : 'Unable to read extension status.',
      })
    })
    return true
  }

  if (message.type === 'GET_METRICS') {
    void (async () => {
      await verifyUser(message)
      const { [POLICY_STORAGE_KEY]: policy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
      if (policy && policy.userId !== message.userId) {
        throw new Error('No local Distraction Blocker data is available for this account.')
      }
      const { [BLOCKED_ATTEMPTS_STORAGE_KEY]: metrics } = await chrome.storage.local.get(
        BLOCKED_ATTEMPTS_STORAGE_KEY,
      )
      return {
        protocol: PROTOCOL,
        connected: true,
        userId: message.userId,
        count: metrics?.userId === message.userId && Number.isSafeInteger(metrics.count)
          ? metrics.count
          : 0,
        recent: metrics?.userId === message.userId && Array.isArray(metrics.recent)
          ? metrics.recent.slice(0, MAX_RECENT_EVENTS)
          : [],
      }
    })().then(sendResponse).catch((error) => {
      sendResponse({
        protocol: PROTOCOL,
        error: error instanceof Error ? error.message : 'Unable to load blocked navigation metrics.',
      })
    })
    return true
  }

  if (message.type === 'CLEAR_POLICY') {
    void (async () => {
      await verifyUser(message)
      return enqueuePolicyTask(async () => {
        const { [POLICY_STORAGE_KEY]: storedPolicy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
        if (storedPolicy && storedPolicy.userId !== message.userId) {
          throw new Error('Cannot clear a browser policy owned by a different account.')
        }
        await syncDynamicRules({
          codingEnabled: false,
          codingDomains: [],
          distractionEnabled: false,
          distractionDomains: [],
          focusActive: false,
          dashboardDomain: 'localhost',
          supabaseDomain: 'localhost',
        })
        await chrome.alarms.clear(UNLOCK_ALARM_NAME)
        await clearStoredPolicy()
        return readStatusSnapshot()
      })
    })().then(sendResponse).catch((error) => {
      sendResponse({
        protocol: PROTOCOL,
        error: error instanceof Error ? error.message : 'Unable to clear extension policy.',
      })
    })
    return true
  }

  if (message.type === 'START_UNLOCK' || message.type === 'END_UNLOCK') {
    void (async () => {
      const { endpoint, serverNowMs } = await verifyUser(message)
      if (message.type === 'START_UNLOCK') {
        const durationMinutes = message.durationMinutes
        if (![5, 15, 30, 60].includes(durationMinutes)
          || !isRecentlyPasswordAuthenticated(message.accessToken, serverNowMs)) {
          throw new Error('Recent password re-authentication could not be verified. Re-enter your password and try again.')
        }
      }
      return enqueuePolicyTask(async () => {
        const { [POLICY_STORAGE_KEY]: storedPolicy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
        if (!storedPolicy || storedPolicy.userId !== message.userId) {
          throw new Error('No browser policy is available for this signed-in account.')
        }
        const focusActive = await hasActiveFocusSessionOrFailClosed(
          message,
          endpoint,
          storedPolicy.dashboardDomain,
          storedPolicy,
        )
        if (message.type === 'START_UNLOCK') {
          await applyPolicy({
            ...storedPolicy,
            focusActive,
            supabaseDomain: new URL(endpoint).hostname,
            unlockUntil: Date.now() + message.durationMinutes * 60 * 1000,
          })
        } else {
          await applyPolicy({
            ...storedPolicy,
            focusActive,
            supabaseDomain: new URL(endpoint).hostname,
            unlockUntil: null,
          })
        }
        return readStatusSnapshot()
      })
    })().then(sendResponse).catch((error) => {
      sendResponse({
        protocol: PROTOCOL,
        error: error instanceof Error ? error.message : 'Unable to change emergency unlock state.',
      })
    })
    return true
  }

  if (message.type !== 'SET_POLICY') {
    sendResponse({ protocol: PROTOCOL, error: 'Unsupported Coding Mode message.' })
    return false
  }

  void (async () => {
    const codingEnabled = message.codingEnabled ?? message.enabled
    const codingSites = message.codingSites ?? message.permittedSites
    const distractionEnabled = message.distractionEnabled === true
    const distractionSites = message.distractionSites ?? []
    if (typeof codingEnabled !== 'boolean'
      || typeof distractionEnabled !== 'boolean'
      || !Array.isArray(codingSites)
      || codingSites.length > MAX_PERMITTED_SITES
      || !Array.isArray(distractionSites)
      || distractionSites.length > MAX_DISTRACTION_SITES) {
      throw new Error('Invalid Coding Mode policy.')
    }
    const allSites = [...codingSites, ...distractionSites]
    if (allSites.some((site) => (
      !site
      || typeof site !== 'object'
      || typeof site.id !== 'string'
      || !/^[a-zA-Z0-9_-]{1,80}$/.test(site.id)
      || typeof site.domain !== 'string'
      || typeof site.enabled !== 'boolean'
    ))) {
      throw new Error('Invalid website entry in Coding Mode policy.')
    }
    const { endpoint } = await verifyUser(message)

    const codingDomains = codingSites.filter((site) => site.enabled).map((site) => normalizeDomain(site.domain))
    const distractionDomains = distractionSites.filter((site) => site.enabled).map((site) => normalizeDomain(site.domain))
    if (new Set(codingDomains).size !== codingDomains.length
      || new Set(distractionDomains).size !== distractionDomains.length) {
      throw new Error('Duplicate website domains are not allowed.')
    }
    const siteIds = allSites.map((site) => site.id)
    if (new Set(siteIds).size !== siteIds.length) {
      throw new Error('Duplicate website IDs are not allowed.')
    }
    const revision = Number.isSafeInteger(message.revision) && message.revision > 0
      ? message.revision
      : Date.now()
    const senderUrl = sender.url || (sender.origin ? `${sender.origin}/` : '')
    const dashboardDomain = new URL(senderUrl).hostname
    return enqueuePolicyTask(async () => {
      const { [POLICY_STORAGE_KEY]: currentPolicy } = await chrome.storage.local.get(POLICY_STORAGE_KEY)
      if (currentPolicy?.userId === message.userId && revision <= currentPolicy.revision) {
        throw new Error('A newer browser policy has already been applied.')
      }
      const policy = {
        userId: message.userId,
        revision,
        codingEnabled,
        codingDomains,
        distractionEnabled,
        distractionDomains,
        focusActive: false,
        dashboardDomain: normalizeDomain(dashboardDomain),
        supabaseDomain: normalizeDomain(new URL(endpoint).hostname),
      }
      policy.focusActive = await hasActiveFocusSessionOrFailClosed(
        message,
        endpoint,
        dashboardDomain,
        policy,
      )
      await applyPolicy(policy)
      return readStatusSnapshot()
    })
  })().then(sendResponse).catch((error) => {
    sendResponse({
      protocol: PROTOCOL,
      error: error instanceof Error ? error.message : 'Unable to apply Coding Mode.',
    })
  })
  return true
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => (
  handleDashboardMessage(message, sender, sendResponse, true)
))
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => (
  handleDashboardMessage(message, sender, sendResponse, false)
))
