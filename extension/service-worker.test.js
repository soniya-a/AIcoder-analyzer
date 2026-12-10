import { beforeEach, describe, expect, it, vi } from 'vitest'

const externalListeners = []
const internalListeners = []
const navigationErrorListeners = []
const alarmListeners = []
const startupListeners = []
const storedValues = {}
const alarms = new Map()
let dynamicRules = []
let revision = 100
let activeSessions = []
let sessionQueryFails = false
const USER_ID = '00000000-0000-4000-8000-000000000101'
const PROTOCOL = 'ai-coder-analyzer-v1'

const chromeMock = {
  runtime: {
    id: 'abcdefghijklmnopabcdefghijklmnop',
    onInstalled: { addListener: vi.fn() },
    onStartup: { addListener: (listener) => startupListeners.push(listener) },
    onMessage: {
      addListener: (listener) => internalListeners.push(listener),
    },
    onMessageExternal: {
      addListener: (listener) => externalListeners.push(listener),
    },
  },
  alarms: {
    create: vi.fn((name, info) => alarms.set(name, info)),
    clear: vi.fn(async (name) => alarms.delete(name)),
    onAlarm: { addListener: (listener) => alarmListeners.push(listener) },
  },
  webNavigation: {
    onErrorOccurred: {
      addListener: (listener) => navigationErrorListeners.push(listener),
    },
  },
  storage: {
    local: {
      get: vi.fn(async (key) => ({ [key]: storedValues[key] })),
      set: vi.fn(async (values) => Object.assign(storedValues, values)),
      remove: vi.fn(async (key) => { delete storedValues[key] }),
    },
  },
  declarativeNetRequest: {
    updateDynamicRules: vi.fn(async ({ removeRuleIds, addRules }) => {
      dynamicRules = dynamicRules.filter((rule) => !removeRuleIds.includes(rule.id))
      dynamicRules.push(...addRules)
    }),
    getDynamicRules: vi.fn(async () => dynamicRules),
  },
}

vi.stubGlobal('chrome', chromeMock)
vi.stubGlobal('fetch', vi.fn(async (input) => {
  const url = String(input)
  const body = url.endsWith('/auth/v1/user')
    ? { id: USER_ID }
    : url.includes('/rest/v1/focus_sessions?')
      ? sessionQueryFails
        ? null
        : activeSessions
      : {}
  return new Response(JSON.stringify(body), {
    status: sessionQueryFails && url.includes('/rest/v1/focus_sessions?') ? 503 : 200,
    headers: { 'Content-Type': 'application/json' },
  })
}))

await import('./service-worker.js')

function sendMessage(message, sender = {
  id: chromeMock.runtime.id,
  url: 'http://localhost:5173/filters',
}) {
  return new Promise((resolve) => {
    const listener = internalListeners[0]
    const isAsync = listener(message, sender, resolve)
    if (!isAsync) resolve(undefined)
  })
}

function sendExternalMessage(message, sender = {
  url: 'https://ai-coder-analyzer.onrender.com/filters',
}) {
  return new Promise((resolve) => {
    const listener = externalListeners[0]
    const isAsync = listener(message, sender, resolve)
    if (!isAsync) resolve(undefined)
  })
}

function policyMessage(overrides = {}) {
  return {
    protocol: PROTOCOL,
    type: 'SET_POLICY',
    userId: USER_ID,
    accessToken: 'authenticated-access-token-for-testing',
    supabaseUrl: 'https://example-project.supabase.co',
    supabaseKey: 'public-anon-key-for-testing',
    revision: ++revision,
    codingEnabled: true,
    codingSites: [{ id: 'github', domain: 'github.com', enabled: true }],
    distractionEnabled: false,
    distractionSites: [],
    ...overrides,
  }
}

function freshPasswordToken(issuedAtMs = Date.now()) {
  const nowSeconds = Math.floor(issuedAtMs / 1000)
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    iat: nowSeconds,
    amr: [{ method: 'password', timestamp: nowSeconds }],
  })}.test-signature`
}

function unlockMessage(overrides = {}) {
  return {
    ...metricsMessage(),
    type: 'START_UNLOCK',
    durationMinutes: 5,
    accessToken: freshPasswordToken(),
    ...overrides,
  }
}

function metricsMessage() {
  return {
    protocol: PROTOCOL,
    type: 'GET_METRICS',
    userId: USER_ID,
    accessToken: 'authenticated-access-token-for-testing',
    supabaseUrl: 'https://example-project.supabase.co',
    supabaseKey: 'public-anon-key-for-testing',
  }
}

async function flushNavigationQueue() {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('shared Coding Mode and Distraction Blocker extension', () => {
  beforeEach(() => {
    dynamicRules = []
    revision = 100
    activeSessions = []
    sessionQueryFails = false
    for (const key of Object.keys(storedValues)) delete storedValues[key]
    alarms.clear()
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input)
      const body = url.endsWith('/auth/v1/user')
        ? { id: USER_ID }
        : url.includes('/rest/v1/focus_sessions?')
          ? sessionQueryFails
            ? null
            : activeSessions
          : {}
      return new Response(JSON.stringify(body), {
        status: sessionQueryFails && url.includes('/rest/v1/focus_sessions?') ? 503 : 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
  })

  it('verifies the authenticated user and independently installs/removes Coding Mode', async () => {
    const enabled = await sendMessage(policyMessage())
    expect(enabled).toMatchObject({ protocol: PROTOCOL, connected: true, enabled: true, distractionActive: false })
    expect(dynamicRules).toHaveLength(1)
    expect(dynamicRules[0].condition.resourceTypes).toEqual(['main_frame'])
    expect(dynamicRules[0].condition.excludedRequestDomains).toContain('github.com')
    expect(dynamicRules[0].condition.excludedDomains).toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(
      'https://example-project.supabase.co/auth/v1/user',
      expect.objectContaining({
        headers: expect.objectContaining({ apikey: 'public-anon-key-for-testing' }),
      }),
    )

    const disabled = await sendMessage(policyMessage({ codingEnabled: false, codingSites: [] }))
    expect(disabled).toMatchObject({ protocol: PROTOCOL, connected: true, enabled: false })
    expect(dynamicRules).toHaveLength(0)
  })

  it('activates distraction blocking only during focus and preserves Coding Mode when disabling it', async () => {
    activeSessions = [{ id: 'active-session' }]
    const active = await sendMessage(policyMessage({
      distractionEnabled: true,
      distractionSites: [{ id: 'distraction-instagram', domain: 'instagram.com', enabled: true }],
    }))
    expect(active).toMatchObject({
      enabled: true,
      distractionActive: true,
      focusActive: true,
      focusModeActive: true,
      policySynced: true,
    })
    expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 2, 3])

    activeSessions = []
    const ended = await sendMessage(policyMessage({
      distractionEnabled: true,
      distractionSites: [{ id: 'distraction-instagram', domain: 'instagram.com', enabled: true }],
      focusActive: true,
    }))
    expect(ended).toMatchObject({
      enabled: true,
      distractionActive: false,
      focusActive: false,
      focusModeActive: false,
      policySynced: true,
    })
    expect(dynamicRules.map((rule) => rule.id)).toEqual([1])

    activeSessions = [{ id: 'active-session' }]
    const focusResumed = await sendMessage(policyMessage({
      distractionEnabled: true,
      distractionSites: [{ id: 'distraction-instagram', domain: 'instagram.com', enabled: true }],
    }))
    expect(focusResumed.distractionActive).toBe(true)
    expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 2, 3])
    activeSessions = []
    const blockerDisabled = await sendMessage(policyMessage({
      distractionEnabled: false,
      distractionSites: [],
      focusActive: true,
    }))
    expect(blockerDisabled.enabled).toBe(true)
    expect(blockerDisabled.distractionActive).toBe(false)
    expect(dynamicRules.map((rule) => rule.id)).toEqual([1])
  })

  it('gives the Coding Mode allowlist precedence over distraction entries', async () => {
    activeSessions = [{ id: 'active-session' }]
    const response = await sendMessage(policyMessage({
      codingSites: [
        { id: 'github', domain: 'github.com', enabled: true },
        { id: 'youtube', domain: 'youtube.com', enabled: true },
      ],
      distractionEnabled: true,
      distractionSites: [
        { id: 'distraction-youtube', domain: 'youtube.com', enabled: true },
        { id: 'distraction-instagram', domain: 'instagram.com', enabled: true },
      ],
    }))
    expect(response.distractionActive).toBe(true)
    const distractionRule = dynamicRules.find((rule) => rule.id === 2)
    expect(distractionRule.condition.excludedRequestDomains).toContain('youtube.com')
  })

  it('ignores a dashboard focus claim and derives restrictions from the authenticated database session', async () => {
    const inactive = await sendMessage(policyMessage({ focusActive: true }))
    expect(inactive.focusActive).toBe(false)
    expect(inactive.focusModeActive).toBe(false)
    expect(dynamicRules.map((rule) => rule.id)).toEqual([1])

    activeSessions = [{ id: 'server-recorded-session' }]
    const active = await sendMessage(policyMessage({ focusActive: false }))
    expect(active.focusActive).toBe(true)
    expect(active.focusModeActive).toBe(true)
    expect(dynamicRules.map((rule) => rule.id)).toContain(3)
    const sessionRequest = vi.mocked(fetch).mock.calls.find(([url]) => (
      String(url).includes('/rest/v1/focus_sessions?')
    ))
    expect(String(sessionRequest[0])).toContain(`user_id=eq.${USER_ID}`)
    expect(String(sessionRequest[0])).toContain('status=eq.in_progress')
    expect(sessionRequest[1].headers.Authorization).toBe(
      'Bearer authenticated-access-token-for-testing',
    )
  })

  it('applies a strict fail-closed rule and reports an error when Supabase cannot verify session state', async () => {
    sessionQueryFails = true
    const response = await sendMessage(policyMessage())
    expect(response.error).toContain('Supabase could not verify the active focus session')
    expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 3])

    const status = await sendMessage({ protocol: PROTOCOL, type: 'GET_STATUS' })
    expect(status).toMatchObject({
      connected: true,
      policySynced: false,
      policySyncState: 'error',
      focusModeActive: true,
    })
  })

  it('rejects unauthenticated or mismatched user policies', async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({
      id: '00000000-0000-4000-8000-000000000102',
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    const result = await sendMessage(policyMessage())
    expect(result.error).toContain('does not match')
    expect(dynamicRules).toHaveLength(0)
  })

  it('rejects untrusted origins and malformed website entries', async () => {
    const untrusted = await sendMessage(policyMessage(), {
      id: chromeMock.runtime.id,
      url: 'http://localhost:5174/filters',
    })
    expect(untrusted.error).toContain('Untrusted dashboard origin')

    const forgedExtensionSender = await sendMessage(policyMessage(), {
      id: 'abcdefghijklmnopabcdefghijklmnoa',
      url: 'http://localhost:5173/filters',
    })
    expect(forgedExtensionSender.error).toContain('Untrusted dashboard origin')

    const malformed = await sendMessage(policyMessage({
      distractionEnabled: true,
      distractionSites: [{ id: 'bad', domain: 'https://example.com/path', enabled: true }],
      focusActive: true,
    }))
    expect(malformed.error).toContain('website domain')
    expect(dynamicRules).toHaveLength(0)
  })

  it('accepts a loopback Supabase endpoint used by local development', async () => {
    const response = await sendMessage(policyMessage({
      supabaseUrl: 'http://127.0.0.1:54321',
    }))

    expect(response).toMatchObject({
      connected: true,
      policySynced: true,
      focusActive: false,
    })
  })

  it('accepts deployed Render dashboard origins and protects the Render host from blocking', async () => {
    const renderSender = {
      id: chromeMock.runtime.id,
      url: 'https://ai-coder-analyzer.onrender.com/filters',
    }
    const response = await sendMessage(policyMessage(), renderSender)
    expect(response).toMatchObject({
      protocol: PROTOCOL,
      connected: true,
      enabled: true,
      policySynced: true,
    })
    expect(dynamicRules[0].condition.excludedRequestDomains).toContain('ai-coder-analyzer.onrender.com')

    const externalResponse = await sendExternalMessage({
      protocol: PROTOCOL,
      type: 'GET_STATUS',
    }, { url: 'https://ai-coder-analyzer.onrender.com/' })
    expect(externalResponse).toMatchObject({
      protocol: PROTOCOL,
      connected: true,
      policySynced: true,
    })

    const liveRenderResponse = await sendExternalMessage({
      protocol: PROTOCOL,
      type: 'GET_STATUS',
    }, { url: 'https://aicoder-analyzer.onrender.com/login' })
    expect(liveRenderResponse).toMatchObject({
      protocol: PROTOCOL,
      connected: true,
      policySynced: true,
    })
  })

  it('counts only blocked distraction domains and returns domain/timestamp data', async () => {
    activeSessions = [{ id: 'active-session' }]
    await sendMessage(policyMessage({
      codingEnabled: false,
      codingSites: [],
      distractionEnabled: true,
      distractionSites: [{ id: 'distraction-instagram', domain: 'instagram.com', enabled: true }],
      focusActive: true,
    }))
    navigationErrorListeners[0]({
      error: 'net::ERR_BLOCKED_BY_CLIENT',
      url: 'https://www.instagram.com/private/path?secret=1',
      timeStamp: 1760000000000,
    })
    navigationErrorListeners[0]({
      error: 'net::ERR_BLOCKED_BY_CLIENT',
      url: 'https://example.com/',
      timeStamp: 1760000000001,
    })
    await flushNavigationQueue()

    const metrics = await sendMessage(metricsMessage())
    expect(metrics).toMatchObject({
      count: 1,
      recent: [{ domain: 'www.instagram.com', timestamp: new Date(1760000000000).toISOString() }],
    })
    expect(JSON.stringify(metrics)).not.toContain('/private/path')
    expect(JSON.stringify(metrics)).not.toContain('secret=1')
  })

  it('reports the active rules through the extension handshake', async () => {
    await sendMessage(policyMessage())
    const status = await sendMessage({ protocol: PROTOCOL, type: 'GET_STATUS' })
    expect(status).toMatchObject({
      protocol: PROTOCOL,
      connected: true,
      enabled: true,
      policySynced: true,
      policySyncState: 'synced',
      focusModeActive: false,
    })
  })

  it('suspends both filters for a bounded unlock and restores them on expiry', async () => {
    let currentTime = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => currentTime)
    try {
      activeSessions = [{ id: 'active-session' }]
      await sendMessage(policyMessage({
        distractionEnabled: true,
        distractionSites: [{ id: 'distraction-instagram', domain: 'instagram.com', enabled: true }],
      }))
      expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 2, 3])

      const unlocked = await sendMessage(unlockMessage())
      expect(unlocked).toMatchObject({ unlockActive: true, enabled: false, distractionActive: false })
      expect(unlocked.policySynced).toBe(true)
      expect(dynamicRules).toHaveLength(0)
      expect(alarms.get('emergency-unlock-expiry').when).toBe(currentTime + 5 * 60 * 1000)

      const refreshed = await sendMessage(policyMessage({
        distractionEnabled: true,
        distractionSites: [{ id: 'distraction-instagram', domain: 'instagram.com', enabled: true }],
      }))
      expect(refreshed.unlockActive).toBe(true)
      expect(dynamicRules).toHaveLength(0)

      currentTime += 5 * 60 * 1000 + 1
      alarmListeners[0]({ name: 'emergency-unlock-expiry' })
      await flushNavigationQueue()
      expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 2, 3])
      expect(storedValues.codingModePolicy.unlockUntil).toBeUndefined()
      const status = await sendMessage({ protocol: PROTOCOL, type: 'GET_STATUS' })
      expect(status).toMatchObject({ policySynced: false, focusModeActive: true })
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('rejects unlock requests without a fresh password-authenticated token', async () => {
    await sendMessage(policyMessage())
    const response = await sendMessage(unlockMessage({
      accessToken: 'authenticated-access-token-for-testing',
      durationMinutes: 15,
    }))
    expect(response.error).toContain('Recent password re-authentication could not be verified')
    expect(dynamicRules).toHaveLength(1)
  })

  it('restores a persisted unlock safely after worker startup and expiry', async () => {
    let currentTime = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => currentTime)
    try {
      activeSessions = [{ id: 'active-session' }]
      await sendMessage(policyMessage())
      const unlocked = await sendMessage(unlockMessage())
      expect(unlocked.unlockActive).toBe(true)
      dynamicRules = []

      startupListeners[0]()
      await flushNavigationQueue()
      expect(dynamicRules).toHaveLength(0)
      expect(alarms.has('emergency-unlock-expiry')).toBe(true)
      const startupStatus = await sendMessage({ protocol: PROTOCOL, type: 'GET_STATUS' })
      expect(startupStatus.policySynced).toBe(false)

      currentTime += 5 * 60 * 1000 + 1
      startupListeners[0]()
      await flushNavigationQueue()
      expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 3])
      expect(storedValues.codingModePolicy.unlockUntil).toBeUndefined()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('restores persisted focus restrictions after extension startup and re-verifies them on dashboard sync', async () => {
    activeSessions = [{ id: 'active-session' }]
    await sendMessage(policyMessage())
    expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 3])

    dynamicRules = []
    startupListeners[0]()
    await flushNavigationQueue()
    expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 3])

    const restoredStatus = await sendMessage({ protocol: PROTOCOL, type: 'GET_STATUS' })
    expect(restoredStatus).toMatchObject({
      connected: true,
      policySynced: false,
      policySyncState: 'stale',
      focusModeActive: true,
    })

    const synchronized = await sendMessage(policyMessage())
    expect(synchronized).toMatchObject({
      policySynced: true,
      policySyncState: 'synced',
      focusActive: true,
      focusModeActive: true,
    })
  })

  it('reports dynamic extensionId and matches IDL-normalized Chrome rule shapes', async () => {
    activeSessions = [{ id: 'active-session' }]
    const response = await sendMessage(policyMessage())
    expect(response.extensionId).toBe(chromeMock.runtime.id)

    dynamicRules = dynamicRules.map((rule) => ({
      priority: rule.priority,
      id: rule.id,
      action: { type: rule.action.type },
      condition: {
        resourceTypes: [...rule.condition.resourceTypes],
        urlFilter: rule.condition.urlFilter,
        excludedRequestDomains: [...rule.condition.excludedRequestDomains].reverse(),
      },
    }))

    const status = await sendMessage({ protocol: PROTOCOL, type: 'GET_STATUS' })
    expect(status).toMatchObject({
      connected: true,
      extensionId: chromeMock.runtime.id,
      policySynced: true,
      focusModeActive: true,
    })
  })

  it('supports early END_UNLOCK restoration without waiting for alarm expiry', async () => {
    activeSessions = [{ id: 'active-session' }]
    await sendMessage(policyMessage({
      distractionEnabled: true,
      distractionSites: [{ id: 'distraction-instagram', domain: 'instagram.com', enabled: true }],
    }))
    await sendMessage(unlockMessage())
    expect(dynamicRules).toHaveLength(0)

    const restored = await sendMessage({
      ...metricsMessage(),
      type: 'END_UNLOCK',
    })
    expect(restored).toMatchObject({
      unlockActive: false,
      unlockUntil: null,
      policySynced: true,
      enabled: true,
      distractionActive: true,
      focusModeActive: true,
    })
    expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([1, 2, 3])
    expect(alarms.has('emergency-unlock-expiry')).toBe(false)
  })

  it('validates unlock tokens against the Supabase server Date header when local clocks drift', async () => {
    const serverNowMs = Date.now() - 20 * 60 * 1000
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: USER_ID }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            Date: new Date(serverNowMs).toUTCString(),
          },
        })
      }
      return new Response(JSON.stringify(activeSessions), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    activeSessions = [{ id: 'active-session' }]
    await sendMessage(policyMessage())

    const rejected = await sendMessage(unlockMessage({
      accessToken: freshPasswordToken(serverNowMs - 120 * 1000),
    }))
    expect(rejected.error).toContain('Recent password re-authentication could not be verified')

    const unlocked = await sendMessage(unlockMessage({
      accessToken: freshPasswordToken(serverNowMs - 5 * 1000),
    }))
    expect(unlocked).toMatchObject({
      unlockActive: true,
      policySynced: true,
    })
  })

  it('clears extension policy and DNR rules on CLEAR_POLICY while preserving local metrics and rejecting mismatched accounts', async () => {
    activeSessions = [{ id: 'active-session' }]
    await sendMessage(policyMessage({
      codingEnabled: false,
      codingSites: [],
      distractionEnabled: true,
      distractionSites: [{ id: 'distraction-instagram', domain: 'instagram.com', enabled: true }],
    }))
    navigationErrorListeners[0]({
      error: 'net::ERR_BLOCKED_BY_CLIENT',
      frameId: 1,
      url: 'https://www.instagram.com/embed',
      timeStamp: 1760000000000,
    })
    navigationErrorListeners[0]({
      error: 'net::ERR_BLOCKED_BY_CLIENT',
      frameId: 0,
      url: 'https://www.instagram.com/',
      timeStamp: 1760000000005,
    })
    await flushNavigationQueue()

    const wrongAccountClear = await sendMessage({
      ...metricsMessage(),
      userId: '00000000-0000-4000-8000-000000000102',
      type: 'CLEAR_POLICY',
    })
    expect(wrongAccountClear.error).toContain('does not match')
    expect(dynamicRules.map((rule) => rule.id).sort()).toEqual([2, 3])

    const cleared = await sendMessage({
      ...metricsMessage(),
      type: 'CLEAR_POLICY',
    })
    expect(cleared).toMatchObject({
      connected: true,
      userId: null,
      policySynced: false,
      enabled: false,
      focusActive: false,
      focusModeActive: false,
    })
    expect(dynamicRules).toHaveLength(0)
    expect(storedValues.codingModePolicy).toBeUndefined()

    const metrics = await sendMessage(metricsMessage())
    expect(metrics.count).toBe(1)
  })

  it('responds to PING and PING_EXTENSION messages immediately with connection confirmation', async () => {
    const pingResponse = await sendMessage({
      protocol: PROTOCOL,
      type: 'PING',
    })
    expect(pingResponse).toEqual({
      protocol: PROTOCOL,
      connected: true,
      extensionId: chromeMock.runtime.id,
    })

    const pingExtResponse = await sendMessage({
      protocol: PROTOCOL,
      type: 'PING_EXTENSION',
    })
    expect(pingExtResponse).toEqual({
      protocol: PROTOCOL,
      connected: true,
      extensionId: chromeMock.runtime.id,
    })
  })
})
