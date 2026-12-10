import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const USER_ID = '00000000-0000-4000-8000-000000000101'

const supabaseState = {
  session: {
    access_token: 'session-token-for-testing-123456',
    user: { id: USER_ID },
  },
  codingData: {
    enabled: false,
    permitted_sites: [
      { id: 'github', domain: 'github.com', enabled: true },
      { id: 'mdn', domain: 'developer.mozilla.org', enabled: true },
    ],
  },
  distractionData: {
    enabled: false,
    categories: [],
    custom_sites: [],
  },
}

vi.mock('../lib/supabase', () => ({
  supabaseUrl: 'https://example-project.supabase.co',
  supabaseKey: 'public-anon-key-for-testing',
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: supabaseState.session }, error: null })),
    },
    from: vi.fn((table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (table === 'coding_mode_settings') {
              return { data: supabaseState.codingData, error: null }
            }
            if (table === 'distraction_blocker_settings') {
              return { data: supabaseState.distractionData, error: null }
            }
            return { data: null, error: null }
          },
        }),
      }),
    })),
  },
}))

const {
  clearExtensionPolicy,
  CODING_MODE_PROTOCOL,
  endEmergencyUnlock,
  EXTENSION_STATUS_EVENT,
  EXTENSION_SYNC_REQUEST_EVENT,
  getExtensionStatus,
  requestExtensionSync,
  startEmergencyUnlock,
  syncExtensionPolicy,
} = await import('./codingModeExtension')

function installWindowBridge(
  handler: (message: Record<string, unknown>) => unknown,
) {
  let messageListener: ((event: unknown) => void) | undefined
  const postedMessages: Array<Record<string, unknown>> = []
  const dispatchedEvents: Array<{ type: string; detail?: unknown }> = []

  class FakeCustomEvent {
    type: string
    detail: unknown
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type
      this.detail = init?.detail
    }
  }

  class FakeEvent {
    type: string
    constructor(type: string) {
      this.type = type
    }
  }

  const windowMock = {
    location: { origin: 'http://localhost:5173' },
    crypto: {
      randomUUID: () => `11111111-1111-4111-8111-${String(postedMessages.length).padStart(12, '0')}`,
    },
    addEventListener: vi.fn((_type: string, listener: (event: unknown) => void) => {
      messageListener = listener
    }),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn((event: { type: string; detail?: unknown }) => {
      dispatchedEvents.push({ type: event.type, detail: event.detail })
      return true
    }),
    setTimeout,
    clearTimeout,
    postMessage: vi.fn((request: { id: string; message: Record<string, unknown> }) => {
      postedMessages.push(request.message)
      const response = handler(request.message)
      queueMicrotask(() => {
        messageListener?.({
          source: windowMock,
          origin: windowMock.location.origin,
          data: {
            channel: 'ai-coder-analyzer-extension-bridge-v1',
            direction: 'response',
            id: request.id,
            response,
          },
        })
      })
    }),
  }

  vi.stubGlobal('window', windowMock)
  vi.stubGlobal('CustomEvent', FakeCustomEvent)
  vi.stubGlobal('Event', FakeEvent)

  return { postedMessages, dispatchedEvents }
}

describe('codingModeExtension dashboard bridge client', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    supabaseState.session = {
      access_token: 'session-token-for-testing-123456',
      user: { id: USER_ID },
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('serializes concurrent syncExtensionPolicy calls with increasing revisions and emits status', async () => {
    const { postedMessages, dispatchedEvents } = installWindowBridge((message) => ({
      protocol: CODING_MODE_PROTOCOL,
      connected: true,
      extensionId: 'abcdefghijklmnopabcdefghijklmnop',
      userId: USER_ID,
      policySynced: true,
      policySyncState: 'synced',
      focusActive: message.revision === postedMessages[1]?.revision,
      focusModeActive: message.revision === postedMessages[1]?.revision,
      unlockActive: false,
    }))

    const [first, second] = await Promise.all([
      syncExtensionPolicy(USER_ID, false),
      syncExtensionPolicy(USER_ID, true),
    ])

    expect(postedMessages).toHaveLength(2)
    expect(Number(postedMessages[1].revision)).toBeGreaterThan(Number(postedMessages[0].revision))
    expect(first.focusActive).toBe(false)
    expect(second.focusActive).toBe(true)
    expect(dispatchedEvents.filter((event) => event.type === EXTENSION_STATUS_EVENT)).toHaveLength(2)
  })

  it('rejects focus sync when extension disagrees with expected focus enforcement and emits error', async () => {
    const { dispatchedEvents } = installWindowBridge(() => ({
      protocol: CODING_MODE_PROTOCOL,
      connected: true,
      userId: USER_ID,
      policySynced: true,
      policySyncState: 'synced',
      focusActive: true,
      focusModeActive: false,
      unlockActive: false,
    }))

    await expect(syncExtensionPolicy(USER_ID, true)).rejects.toThrow(
      'Chrome did not confirm the expected focus-session restrictions.',
    )

    const errorEvents = dispatchedEvents.filter((event) => event.type === EXTENSION_STATUS_EVENT)
    expect(errorEvents).toHaveLength(1)
    expect(errorEvents[0].detail).toMatchObject({
      error: 'Chrome did not confirm the expected focus-session restrictions.',
    })
  })

  it('passes fresh accessTokenOverride to START_UNLOCK and restores via END_UNLOCK', async () => {
    const { postedMessages } = installWindowBridge((message) => {
      if (message.type === 'START_UNLOCK') {
        return {
          protocol: CODING_MODE_PROTOCOL,
          connected: true,
          userId: USER_ID,
          policySynced: true,
          policySyncState: 'synced',
          focusActive: true,
          focusModeActive: false,
          unlockActive: true,
          unlockUntil: Date.now() + 300_000,
        }
      }
      return {
        protocol: CODING_MODE_PROTOCOL,
        connected: true,
        userId: USER_ID,
        policySynced: true,
        policySyncState: 'synced',
        focusActive: true,
        focusModeActive: true,
        unlockActive: false,
        unlockUntil: null,
      }
    })

    await expect(startEmergencyUnlock(USER_ID, 10)).rejects.toThrow(
      'Choose an unlock duration of 5, 15, 30, or 60 minutes.',
    )

    const unlocked = await startEmergencyUnlock(USER_ID, 5, 'fresh-reauth-token-123456')
    expect(unlocked.unlockActive).toBe(true)
    expect(postedMessages[0].accessToken).toBe('fresh-reauth-token-123456')

    const restored = await endEmergencyUnlock(USER_ID)
    expect(restored.unlockActive).toBe(false)
    expect(restored.focusModeActive).toBe(true)
  })

  it('clears extension policy only when connected for the signed-in user and emits sync request events', async () => {
    const { postedMessages, dispatchedEvents } = installWindowBridge((message) => {
      if (message.type === 'GET_STATUS') {
        return {
          protocol: CODING_MODE_PROTOCOL,
          connected: true,
          userId: USER_ID,
          policySynced: true,
        }
      }
      return {
        protocol: CODING_MODE_PROTOCOL,
        connected: true,
        userId: null,
        policySynced: false,
      }
    })

    const cleared = await clearExtensionPolicy(USER_ID)
    expect(cleared?.userId).toBeNull()
    expect(postedMessages.map((msg) => msg.type)).toEqual(['GET_STATUS', 'CLEAR_POLICY'])

    requestExtensionSync()
    expect(dispatchedEvents.some((event) => event.type === EXTENSION_SYNC_REQUEST_EVENT)).toBe(true)
  })

  it('supports direct external runtime messaging when chrome.runtime.sendMessage is available with target ID', async () => {
    installWindowBridge(() => ({
      protocol: CODING_MODE_PROTOCOL,
      connected: true,
      userId: USER_ID,
      policySynced: true,
    }))
    let externalMsgSent: Record<string, unknown> | null = null
    const windowMock = (globalThis as unknown as { window: Record<string, unknown> }).window
    windowMock.chrome = {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((extId: string, msg: Record<string, unknown>, callback: (res: unknown) => void) => {
          externalMsgSent = msg
          callback({
            protocol: CODING_MODE_PROTOCOL,
            connected: true,
            extensionId: extId,
            userId: USER_ID,
            policySynced: true,
          })
        }),
      },
    }
    windowMock.localStorage = {
      getItem: vi.fn((key: string) => (key === 'ai-coder-analyzer-extension-id' ? 'stored-ext-id-123' : null)),
      setItem: vi.fn(),
    }

    const status = await getExtensionStatus()
    expect(status.connected).toBe(true)
    expect(status.extensionId).toBe('stored-ext-id-123')
    expect(externalMsgSent).toMatchObject({ type: 'GET_STATUS' })
  })
})

