const BRIDGE_CHANNEL = 'ai-coder-analyzer-extension-bridge-v1'
const REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const BRIDGE_INSTANCE_ATTR = 'data-ai-coder-bridge-id'
const bridgeInstanceId = `${Date.now()}-${Math.random()}`

function claimBridge() {
  if (typeof document !== 'undefined' && document.documentElement) {
    const existing = document.documentElement.getAttribute(BRIDGE_INSTANCE_ATTR)
    if (!existing) {
      document.documentElement.setAttribute(BRIDGE_INSTANCE_ATTR, bridgeInstanceId)
      if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
        document.documentElement.setAttribute('data-ai-coder-extension-id', chrome.runtime.id)
      }
      return true
    }
    return existing === bridgeInstanceId
  }
  return true
}

// Try claiming immediately
claimBridge()

// Also re-attempt on DOMContentLoaded if documentElement was not ready at document_start
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('DOMContentLoaded', claimBridge, { once: true })
}

window.addEventListener('message', (event) => {
  if (!claimBridge()) return
  if (event.source !== window || event.origin !== window.location.origin) return
  const request = event.data
  if (!request
    || request.channel !== BRIDGE_CHANNEL
    || request.direction !== 'request'
    || typeof request.id !== 'string'
    || !REQUEST_ID_PATTERN.test(request.id)
    || !request.message
    || typeof request.message !== 'object') return

  const sendBridgeResponse = (response) => {
    window.postMessage({
      channel: BRIDGE_CHANNEL,
      direction: 'response',
      id: request.id,
      response,
    }, window.location.origin)
  }

  try {
    chrome.runtime.sendMessage(request.message, (response) => {
      const error = chrome.runtime.lastError?.message
      sendBridgeResponse(
        error
          ? { protocol: 'ai-coder-analyzer-v1', error }
          : response ?? {
              protocol: 'ai-coder-analyzer-v1',
              error: 'The Chrome extension worker did not return a response.',
            },
      )
    })
  } catch (error) {
    const message = error && typeof error === 'object' && typeof error.message === 'string'
      ? error.message
      : ''
    sendBridgeResponse({
      protocol: 'ai-coder-analyzer-v1',
      error: message
        ? `${message} Reload this dashboard tab to reconnect.`
        : 'The Chrome extension context is unavailable. Reload this dashboard tab to reconnect.',
    })
  }
})
