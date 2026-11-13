import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(new URL('./content-script.js', import.meta.url), 'utf8')
const origin = 'http://localhost:5173'
const requestId = '11111111-1111-4111-8111-111111111111'
const channel = 'ai-coder-analyzer-extension-bridge-v1'

function createBridge(response) {
  let messageListener
  const replies = []
  const pageWindow = {
    location: { origin },
    addEventListener: vi.fn((type, listener) => {
      if (type === 'message') messageListener = listener
    }),
    postMessage: vi.fn((message, targetOrigin) => replies.push({ message, targetOrigin })),
  }
  const sendMessage = vi.fn((_message, callback) => callback(response))
  runInNewContext(source, {
    window: pageWindow,
    chrome: { runtime: { sendMessage, lastError: null } },
  })
  return { pageWindow, replies, sendMessage, dispatch: (event) => messageListener(event) }
}

describe('Chrome content-script bridge', () => {
  it('relays same-origin dashboard messages to the extension worker', () => {
    const response = { protocol: 'ai-coder-analyzer-v1', connected: true }
    const bridge = createBridge(response)
    const message = { protocol: response.protocol, type: 'GET_STATUS' }

    bridge.dispatch({
      source: bridge.pageWindow,
      origin,
      data: { channel, direction: 'request', id: requestId, message },
    })

    expect(bridge.sendMessage).toHaveBeenCalledWith(message, expect.any(Function))
    expect(bridge.replies).toEqual([{
      message: { channel, direction: 'response', id: requestId, response },
      targetOrigin: origin,
    }])
  })

  it('does not relay messages from another origin or window', () => {
    const bridge = createBridge({ protocol: 'ai-coder-analyzer-v1', connected: true })
    const request = { channel, direction: 'request', id: requestId, message: { type: 'GET_STATUS' } }

    bridge.dispatch({ source: bridge.pageWindow, origin: 'https://untrusted.example', data: request })
    bridge.dispatch({ source: {}, origin, data: request })

    expect(bridge.sendMessage).not.toHaveBeenCalled()
    expect(bridge.replies).toHaveLength(0)
  })

  it('ignores malformed request IDs', () => {
    const bridge = createBridge({ protocol: 'ai-coder-analyzer-v1', connected: true })

    bridge.dispatch({
      source: bridge.pageWindow,
      origin,
      data: { channel, direction: 'request', id: 'bad-id', message: { type: 'GET_STATUS' } },
    })

    expect(bridge.sendMessage).not.toHaveBeenCalled()
  })

  it('returns an immediate error when chrome.runtime.sendMessage throws after extension reload', () => {
    let messageListener
    const replies = []
    const pageWindow = {
      location: { origin },
      addEventListener: vi.fn((type, listener) => {
        if (type === 'message') messageListener = listener
      }),
      postMessage: vi.fn((message, targetOrigin) => replies.push({ message, targetOrigin })),
    }
    const sendMessage = vi.fn(() => {
      throw new Error('Extension context invalidated.')
    })
    runInNewContext(source, {
      window: pageWindow,
      chrome: { runtime: { sendMessage, lastError: null } },
    })

    messageListener({
      source: pageWindow,
      origin,
      data: {
        channel,
        direction: 'request',
        id: requestId,
        message: { protocol: 'ai-coder-analyzer-v1', type: 'GET_STATUS' },
      },
    })

    expect(replies).toEqual([{
      message: {
        channel,
        direction: 'response',
        id: requestId,
        response: {
          protocol: 'ai-coder-analyzer-v1',
          error: 'Extension context invalidated. Reload this dashboard tab to reconnect.',
        },
      },
      targetOrigin: origin,
    }])
  })

  it('returns an error when the background worker returns no response', () => {
    const bridge = createBridge(undefined)
    bridge.dispatch({
      source: bridge.pageWindow,
      origin,
      data: {
        channel,
        direction: 'request',
        id: requestId,
        message: { protocol: 'ai-coder-analyzer-v1', type: 'GET_STATUS' },
      },
    })

    expect(bridge.replies[0].message.response).toEqual({
      protocol: 'ai-coder-analyzer-v1',
      error: 'The Chrome extension worker did not return a response.',
    })
  })

  it('claims bridge on document.documentElement when loaded at document_start and relays messages', () => {
    let messageListener
    const replies = []
    const docAttrs = new Map()
    const pageDoc = {
      documentElement: {
        getAttribute: vi.fn((name) => docAttrs.get(name) ?? null),
        setAttribute: vi.fn((name, val) => docAttrs.set(name, val)),
      },
    }
    const pageWindow = {
      location: { origin },
      addEventListener: vi.fn((type, listener) => {
        if (type === 'message') messageListener = listener
      }),
      postMessage: vi.fn((message, targetOrigin) => replies.push({ message, targetOrigin })),
    }
    const response = { protocol: 'ai-coder-analyzer-v1', connected: true }
    const sendMessage = vi.fn((_message, callback) => callback(response))
    runInNewContext(source, {
      window: pageWindow,
      document: pageDoc,
      chrome: { runtime: { sendMessage, lastError: null } },
    })

    messageListener({
      source: pageWindow,
      origin,
      data: {
        channel,
        direction: 'request',
        id: requestId,
        message: { protocol: 'ai-coder-analyzer-v1', type: 'PING' },
      },
    })

    expect(sendMessage).toHaveBeenCalled()
    expect(replies[0].message.response).toEqual(response)
    expect(pageDoc.documentElement.setAttribute).toHaveBeenCalledWith(
      'data-ai-coder-bridge-id',
      expect.any(String),
    )
  })
})
