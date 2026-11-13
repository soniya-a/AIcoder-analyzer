import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_PERMITTED_SITES,
  normalizeWebsiteDomain,
  validatePermittedSites,
} from './codingMode'
import {
  CODING_MODE_PROTOCOL,
  sendExtensionMessage,
} from './codingModeExtension'

describe('Coding Mode website rules', () => {
  it('ships useful coding site suggestions', () => {
    expect(DEFAULT_PERMITTED_SITES.map(({ domain }) => domain)).toContain('github.com')
    expect(DEFAULT_PERMITTED_SITES.every(({ enabled }) => enabled)).toBe(true)
  })

  it('normalizes a domain or URL to a lowercase host', () => {
    expect(normalizeWebsiteDomain(' HTTPS://GitHub.com/ ')).toBe('github.com')
    expect(normalizeWebsiteDomain('docs.python.org')).toBe('docs.python.org')
    expect(normalizeWebsiteDomain('http://127.0.0.1/')).toBe('127.0.0.1')
  })

  it.each([
    '',
    'https://user:password@example.com',
    'https://example.com:443',
    'example.com/path',
    'example.com?next=elsewhere',
    'javascript:alert(1)',
    'not a domain',
  ])('rejects invalid website input %s', (value) => {
    expect(() => normalizeWebsiteDomain(value)).toThrow()
  })

  it('rejects duplicate domains after normalization', () => {
    expect(() => validatePermittedSites([
      { id: 'one', domain: 'github.com', enabled: true },
      { id: 'two', domain: 'HTTPS://GITHUB.COM/', enabled: true },
    ])).toThrow('Each website can only be listed once.')
  })

  it('rejects malformed or duplicate IDs in saved settings', () => {
    expect(() => validatePermittedSites([
      { id: 'bad id', domain: 'github.com', enabled: true },
    ])).toThrow('A saved website entry is invalid.')
    expect(() => validatePermittedSites([
      { id: 'same', domain: 'github.com', enabled: true },
      { id: 'same', domain: 'docs.python.org', enabled: false },
    ])).toThrow('Each website entry must have a unique ID.')
    expect(() => validatePermittedSites([{ id: 'x', domain: 'github.com', enabled: 'yes' }]))
      .toThrow('A saved website entry is invalid.')
  })

  it('sends and accepts a status response through the Chrome content-script bridge', async () => {
    let messageListener: ((event: unknown) => void) | undefined
    const windowMock = {
      location: { origin: 'http://localhost:5173' },
      crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111' },
      addEventListener: vi.fn((_type: string, listener: (event: unknown) => void) => {
        messageListener = listener
      }),
      removeEventListener: vi.fn(),
      setTimeout,
      clearTimeout,
      postMessage: vi.fn((request: { id: string }) => {
        messageListener?.({
          source: windowMock,
          origin: windowMock.location.origin,
          data: {
            channel: 'ai-coder-analyzer-extension-bridge-v1',
            direction: 'response',
            id: request.id,
            response: {
              protocol: CODING_MODE_PROTOCOL,
              connected: true,
              enabled: false,
              policySynced: false,
              policySyncState: 'stale',
            },
          },
        })
      }),
    }
    vi.stubGlobal('window', windowMock)

    await expect(sendExtensionMessage({
      protocol: CODING_MODE_PROTOCOL,
      type: 'GET_STATUS',
    })).resolves.toMatchObject({
      protocol: CODING_MODE_PROTOCOL,
      connected: true,
      policySynced: false,
      policySyncState: 'stale',
    })
    expect(windowMock.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'ai-coder-analyzer-extension-bridge-v1',
        direction: 'request',
        message: { protocol: CODING_MODE_PROTOCOL, type: 'GET_STATUS' },
      }),
      'http://localhost:5173',
    )
  })

  it('reports worker failures rather than accepting an error-shaped status', async () => {
    let messageListener: ((event: unknown) => void) | undefined
    const windowMock = {
      location: { origin: 'http://localhost:5173' },
      crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111' },
      addEventListener: vi.fn((_type: string, listener: (event: unknown) => void) => {
        messageListener = listener
      }),
      removeEventListener: vi.fn(),
      setTimeout,
      clearTimeout,
      postMessage: vi.fn((request: { id: string }) => {
        messageListener?.({
          source: windowMock,
          origin: windowMock.location.origin,
          data: {
            channel: 'ai-coder-analyzer-extension-bridge-v1',
            direction: 'response',
            id: request.id,
            response: { protocol: CODING_MODE_PROTOCOL, error: 'Supabase verification failed.' },
          },
        })
      }),
    }
    vi.stubGlobal('window', windowMock)

    await expect(sendExtensionMessage({
      protocol: CODING_MODE_PROTOCOL,
      type: 'SET_POLICY',
    })).rejects.toThrow('Supabase verification failed.')
  })

  it('rejects a response from an unexpected origin', async () => {
    let messageListener: ((event: unknown) => void) | undefined
    const windowMock = {
      location: { origin: 'http://localhost:5173' },
      crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111' },
      addEventListener: vi.fn((_type: string, listener: (event: unknown) => void) => {
        messageListener = listener
      }),
      removeEventListener: vi.fn(),
      setTimeout,
      clearTimeout,
      postMessage: vi.fn((request: { id: string }) => {
        messageListener?.({
          source: windowMock,
          origin: 'https://untrusted.example',
          data: {
            channel: 'ai-coder-analyzer-extension-bridge-v1',
            direction: 'response',
            id: request.id,
            response: { protocol: CODING_MODE_PROTOCOL, connected: true },
          },
        })
      }),
    }
    vi.stubGlobal('window', windowMock)

    await expect(sendExtensionMessage({
      protocol: CODING_MODE_PROTOCOL,
      type: 'GET_STATUS',
    }, 1)).rejects.toThrow('The Chrome extension did not respond.')
  })

  it('reports when the extension content-script bridge is unavailable', async () => {
    vi.stubGlobal('window', {
      location: { origin: 'http://localhost:5173' },
      crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout,
      clearTimeout,
      postMessage: vi.fn(),
    })

    await expect(sendExtensionMessage({
      protocol: CODING_MODE_PROTOCOL,
      type: 'GET_STATUS',
    }, 1)).rejects.toThrow('The Chrome extension did not respond.')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })
})
