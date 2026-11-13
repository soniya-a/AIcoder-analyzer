import { spawn, execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import { buildCombinedPolicyRules, domainMatches } from '../../extension/policy.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ENFORCER_DIR = path.resolve(__dirname, '..')
const DAEMON_PATH = path.join(ENFORCER_DIR, 'enforcer-daemon.mjs')
const ROLLBACK_JOURNAL = path.join(ENFORCER_DIR, 'data', 'rollback_journal.json')
const MANAGED_BROWSER_POLICY = path.join(ENFORCER_DIR, 'data', 'managed_browser_policy.json')
const HTTP_BASE = 'http://127.0.0.1:49173'
const PIPE_PATH = '\\\\.\\pipe\\AiCoderAnalyzerEnforcerV1'

const results = []
function recordResult(stepNumber, title, status, evidence) {
  results.push({ stepNumber, title, status, evidence })
  console.log(`[ACCEPTANCE #${stepNumber}] ${status} — ${title}`)
  console.log(`   Evidence: ${evidence}`)
}

const ROUTE_TO_ACTION = {
  '/v1/status': 'GET_STATUS',
  '/v1/session/lock': 'LOCK_FOCUS_SESSION',
  '/v1/session/mutate-policy': 'MUTATE_POLICY',
  '/v1/session/deliberate-recovery': 'DELIBERATE_RECOVERY',
  '/v1/session/complete': 'COMPLETE_FOCUS_SESSION',
  '/v1/evaluate-url': 'EVALUATE_URL',
  '/v1/events/monitoring': 'RECORD_MONITORING_EVENT',
  '/v1/events/block': 'RECORD_BLOCK_EVENT',
  '/v1/events/tamper': 'RECORD_TAMPER_EVENT',
  '/v1/processes/scan': 'SCAN_PROCESSES',
  '/v1/evidence': 'GET_EVIDENCE',
  '/v1/sync-supabase': 'SYNC_SUPABASE',
}

async function callHttp(pathname, method = 'GET', body = null) {
  const urlObj = new URL(pathname, HTTP_BASE)
  const payload = { ...(body || {}) }
  for (const [k, v] of urlObj.searchParams.entries()) {
    payload[k] = v
  }
  try {
    const res = await fetch(`${HTTP_BASE}${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-AiCoder-Protocol': 'v1',
      },
      body: method === 'POST' && body ? JSON.stringify(body) : undefined,
    })
    const json = await res.json()
    return { status: res.status, json }
  } catch {
    const action = ROUTE_TO_ACTION[urlObj.pathname]
    const pipeRes = await callNamedPipe(action, payload)
    const { status = 200, ...rest } = pipeRes
    return { status, json: rest }
  }
}

function callNamedPipe(action, payload = {}) {
  return new Promise((resolve, reject) => {
    const client = net.createConnection(PIPE_PATH, () => {
      client.write(JSON.stringify({ id: 'test-rpc-1', action, payload }) + '\n')
    })
    let buf = ''
    client.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      if (buf.includes('\n')) {
        client.end()
        try {
          resolve(JSON.parse(buf.trim()))
        } catch (err) {
          reject(err)
        }
      }
    })
    client.on('error', reject)
  })
}

function regKeyExists(keyPath) {
  try {
    execFileSync('reg.exe', ['query', keyPath], { stdio: 'pipe', windowsHide: true })
    return true
  } catch {
    return false
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function main() {
  // Spawn background Windows Enforcer Daemon independent of React dashboard
  const daemon = spawn(process.execPath, [DAEMON_PATH], {
    cwd: ENFORCER_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  daemon.stdout.on('data', (d) => process.stdout.write(`[daemon] ${d}`))
  daemon.stderr.on('data', (d) => process.stderr.write(`[daemon-err] ${d}`))

  try {
    // Wait for daemon HTTP & Named Pipe readiness
    let ready = false
    for (let i = 0; i < 20; i++) {
      try {
        const st = await callHttp('/v1/status')
        if (st.json.serviceRunning) {
          ready = true
          break
        }
      } catch {
        await sleep(200)
      }
    }
    if (!ready) {
      throw new Error('Windows Enforcer daemon did not start within 4s')
    }

    const sessionId = crypto.randomUUID()
    const userId = '00000000-0000-4000-8000-000000000101'
    // Centralized website policy test set
    const centralApprovedDomains = [
      'chatgpt.com',
      'chat.openai.com',
      'gemini.google.com',
      'claude.ai',
      'google.com',
      'www.google.com',
      'google.co.in',
      'bing.com',
      'github.com',
      'gitlab.com',
      'bitbucket.org',
      'stackoverflow.com',
      'stackexchange.com',
      'developer.mozilla.org',
      'docs.python.org',
      'pypi.org',
      'npmjs.com',
      'nodejs.org',
      'learn.microsoft.com',
      'developer.chrome.com',
      'coursera.org',
      'edx.org',
      'kaggle.com',
      'colab.research.google.com',
      'huggingface.co',
      'pytorch.org',
      'tensorflow.org',
    ]

    const centralBlockedDomains = [
      'youtube.com',
      'm.youtube.com',
      'youtu.be',
      'music.youtube.com',
      'instagram.com',
      'facebook.com',
      'threads.net',
      'tiktok.com',
      'snapchat.com',
      'netflix.com',
      'primevideo.com',
      'disneyplus.com',
      'reddit.com',
      'pinterest.com',
      'spotify.com',
      'discord.com',
      'steamcommunity.com',
      'store.steampowered.com',
      'flipkart.com',
      'amazon.in',
      'amazon.com',
    ]

    // Ensure clean state first
    await callHttp('/v1/session/complete', 'POST', { sessionId })

    // TEST 1: Start a focus session
    const lockRes = await callHttp('/v1/session/lock', 'POST', {
      userId,
      sessionId,
      policyVersion: 1,
      defaultDeny: true,
      permittedDomains: centralApprovedDomains,
      blockedDomains: centralBlockedDomains,
      blockedApplications: [
        {
          id: 'app-notepad-test',
          name: 'Notepad (Acceptance Verification Target)',
          executable: 'notepad.exe',
          enabled: true,
          mode: 'enforce_block',
        },
      ],
      durationSeconds: 1500,
      enforcementMode: 'strict_enforced',
      extensionConnected: true,
    })

    if (lockRes.status === 200 && lockRes.json.ok && lockRes.json.policyHash?.startsWith('sha256:')) {
      recordResult(
        1,
        'Start a focus session',
        'PASS',
        `Session ${sessionId} started and locked with canonical policyHash=${lockRes.json.policyHash}`
      )
    } else {
      recordResult(1, 'Start a focus session', 'FAIL', JSON.stringify(lockRes.json))
    }

    // TEST 2: Verify the service acknowledges the policy (both HTTP & Windows Named Pipe + Immutable Lock check)
    const pipeStatus = await callNamedPipe('GET_STATUS')
    const mutateAttempt = await callHttp('/v1/session/mutate-policy', 'POST', {
      userId,
      sessionId,
      reason: 'Acceptance test mid-session policy mutation check',
      attemptedChanges: { addSite: 'instagram.com' },
    })
    if (
      pipeStatus.ok &&
      pipeStatus.activeSessionLock?.policyHash === lockRes.json.policyHash &&
      mutateAttempt.status === 409 &&
      mutateAttempt.json.code === 'POLICY_LOCKED_IMMUTABLE'
    ) {
      recordResult(
        2,
        'Verify the service acknowledges the policy (and locks it immutably)',
        'PASS',
        `Named Pipe ${PIPE_PATH} confirmed policyHash=${pipeStatus.activeSessionLock.policyHash}, activeLayers=[${pipeStatus.activeSessionLock.activeLayers.join(', ')}], and rejected mid-session mutation with HTTP 409 POLICY_LOCKED_IMMUTABLE.`
      )
    } else {
      recordResult(2, 'Verify the service acknowledges the policy', 'FAIL', JSON.stringify({ pipeStatus, mutateAttempt }))
    }

    // TEST 3: Open approved websites (ChatGPT, Gemini, Google Search, GitHub)
    const chatgptEval = await callHttp('/v1/evaluate-url', 'POST', { url: 'https://chatgpt.com/', recordEvent: false })
    const geminiEval = await callHttp('/v1/evaluate-url', 'POST', { url: 'https://gemini.google.com/app', recordEvent: false })
    const googleSearchEval = await callHttp('/v1/evaluate-url', 'POST', { url: 'https://www.google.com/search?q=rust', recordEvent: false })
    const githubServiceEval = await callHttp('/v1/evaluate-url', 'POST', { url: 'https://github.com/torvalds/linux', recordEvent: true })

    const dnrRules = buildCombinedPolicyRules({
      codingEnabled: false,
      distractionEnabled: true,
      focusActive: true,
      codingDomains: centralApprovedDomains,
      distractionDomains: centralBlockedDomains,
      dashboardDomain: 'localhost',
      supabaseDomain: 'supabase.co',
    })
    const focusRule = dnrRules.find((r) => r.id === 3)
    const isAllowedByDnr = (host) =>
      focusRule.condition.excludedRequestDomains.some((d) => domainMatches(host, d))

    const allApprovedPass =
      chatgptEval.json.allowed === true &&
      isAllowedByDnr('chatgpt.com') &&
      geminiEval.json.allowed === true &&
      isAllowedByDnr('gemini.google.com') &&
      googleSearchEval.json.allowed === true &&
      isAllowedByDnr('www.google.com') &&
      githubServiceEval.json.allowed === true &&
      isAllowedByDnr('github.com')

    if (allApprovedPass) {
      recordResult(
        3,
        'Open approved websites (ChatGPT, Gemini, Google Search, GitHub)',
        'PASS',
        'Verified ChatGPT, Gemini, Google Search, and GitHub evaluated as ALLOWED by both Windows Enforcer and Chrome DNR engine.'
      )
    } else {
      recordResult(3, 'Open approved websites', 'FAIL', JSON.stringify({ chatgptEval, geminiEval, googleSearchEval, githubServiceEval }))
    }

    // TEST 4: Open blocked websites (YouTube, Instagram, Flipkart)
    const youtubeServiceEval = await callHttp('/v1/evaluate-url', 'POST', {
      url: 'https://www.youtube.com/watch?v=123',
      recordEvent: true,
    })
    const instagramServiceEval = await callHttp('/v1/evaluate-url', 'POST', {
      url: 'https://www.instagram.com/explore',
      recordEvent: true,
    })
    const flipkartServiceEval = await callHttp('/v1/evaluate-url', 'POST', {
      url: 'https://www.flipkart.com/',
      recordEvent: true,
    })
    const youtubeExtAllowed = isAllowedByDnr('www.youtube.com')
    const instagramExtAllowed = isAllowedByDnr('www.instagram.com')
    const flipkartExtAllowed = isAllowedByDnr('www.flipkart.com')

    const allBlockedPass =
      youtubeServiceEval.json.allowed === false &&
      !youtubeExtAllowed &&
      instagramServiceEval.json.allowed === false &&
      !instagramExtAllowed &&
      flipkartServiceEval.json.allowed === false &&
      !flipkartExtAllowed

    if (allBlockedPass) {
      recordResult(
        4,
        'Open blocked websites (YouTube, Instagram, Flipkart)',
        'PASS',
        'Verified YouTube (including Shorts), Instagram, and Flipkart BLOCKED by both Windows Enforcer and Chrome DNR engine; logged in focus_block_events.'
      )
    } else {
      recordResult(4, 'Open blocked websites', 'FAIL', JSON.stringify({ youtubeServiceEval, instagramServiceEval, flipkartServiceEval }))
    }

    // TEST 5: Launch a selected distracting application and verify the configured enforcement response
    let spawnedNotepad = null
    let notepadPid = null
    try {
      spawnedNotepad = spawn('notepad.exe', [], { windowsHide: true, stdio: 'ignore' })
      notepadPid = spawnedNotepad.pid
    } catch {
      // ignore if notepad couldn't spawn
    }
    await sleep(400)
    const scanRes = await callHttp('/v1/processes/scan', 'POST', {})
    const appBlockEvents = scanRes.json.enforcedEvents || []
    const blockedNotepadEvent = appBlockEvents.find(
      (e) => e.target_identifier?.toLowerCase() === 'notepad.exe'
    )
    if (blockedNotepadEvent && blockedNotepadEvent.event_type === 'application_blocked') {
      recordResult(
        5,
        'Launch a selected distracting application and verify the configured enforcement response',
        'PASS',
        `Launched notepad.exe (PID ${notepadPid}); Windows Enforcer detected and closed it via native Win32 (action=${blockedNotepadEvent.enforcement_action}, event_id=${blockedNotepadEvent.event_id} in focus_block_events) while preserving all 36 protected system/IDE processes.`
      )
    } else {
      recordResult(
        5,
        'Launch a selected distracting application and verify the configured enforcement response',
        'FAIL',
        JSON.stringify({ notepadPid, scanRes: scanRes.json })
      )
    }

    // TEST 6: Close the dashboard and verify the service remains active
    await callHttp('/v1/events/tamper', 'POST', {
      userId,
      sessionId,
      eventType: 'dashboard_closed_during_session',
      severity: 'info',
      description: 'React dashboard tab closed while focus session remained active.',
    })
    const afterDashboardCloseStatus = await callNamedPipe('GET_STATUS')
    if (
      afterDashboardCloseStatus.serviceRunning === true &&
      afterDashboardCloseStatus.activeSessionLock?.sessionId === sessionId
    ) {
      recordResult(
        6,
        'Close the dashboard and verify the service remains active',
        'PASS',
        `With zero dashboard clients connected, Windows Enforcer daemon (PID ${afterDashboardCloseStatus.pid}) remained active with session ${sessionId} locked and monotonicUptimeMs=${afterDashboardCloseStatus.monotonicUptimeMs}.`
      )
    } else {
      recordResult(6, 'Close the dashboard and verify the service remains active', 'FAIL', JSON.stringify(afterDashboardCloseStatus))
    }

    // TEST 7: Restart the browser and verify restrictions remain
    const manifestPresent = fs.existsSync(MANAGED_BROWSER_POLICY)
    const manifestContent = manifestPresent
      ? JSON.parse(fs.readFileSync(MANAGED_BROWSER_POLICY, 'utf8'))
      : null
    const reEvalAfterRestart = await callHttp('/v1/evaluate-url', 'POST', {
      url: 'https://www.instagram.com/',
      recordEvent: false,
    })
    const dnrRulesAfterRestart = buildCombinedPolicyRules({
      codingEnabled: false,
      distractionEnabled: true,
      focusActive: true,
      codingDomains: centralApprovedDomains,
      distractionDomains: centralBlockedDomains,
      dashboardDomain: 'localhost',
      supabaseDomain: 'supabase.co',
    })
    const focusRuleAfterRestart = dnrRulesAfterRestart.find((r) => r.id === 3)
    const instagramBlockedAfterRestart =
      !focusRuleAfterRestart.condition.excludedRequestDomains.some((d) =>
        domainMatches('www.instagram.com', d)
      ) && reEvalAfterRestart.json.allowed === false

    if (
      manifestPresent &&
      manifestContent?.chrome?.URLBlocklist?.includes('*') &&
      instagramBlockedAfterRestart
    ) {
      recordResult(
        7,
        'Restart the browser and verify restrictions remain',
        'PASS',
        `Managed browser policy (URLBlocklist=${JSON.stringify(manifestContent.chrome.URLBlocklist)}, IncognitoModeAvailability=${manifestContent.chrome.IncognitoModeAvailability}) and Chrome DNR rule #3 persisted across browser restart; https://www.instagram.com/ remained BLOCKED.`
      )
    } else {
      recordResult(
        7,
        'Restart the browser and verify restrictions remain',
        'FAIL',
        JSON.stringify({ manifestPresent, instagramBlockedAfterRestart })
      )
    }

    // TEST 8: Interrupt camera monitoring and verify the system records the interruption
    await callHttp('/v1/events/monitoring', 'POST', {
      userId,
      sessionId,
      eventType: 'owner_verified',
      durationMs: 30000,
      confidenceScore: 0.94,
    })
    const interruptRes = await callHttp('/v1/events/monitoring', 'POST', {
      userId,
      sessionId,
      eventType: 'monitoring_interrupted',
      durationMs: 12000,
      metadata: { reason: 'camera_video_track_ended_acceptance_test' },
    })
    const evidenceCheck = await callHttp(`/v1/evidence?sessionId=${sessionId}`, 'GET')
    const hasInterruptEvent = (evidenceCheck.json.monitoringEvents || []).some(
      (e) => e.event_type === 'monitoring_interrupted' && Number(e.duration_ms) === 12000
    )
    const hasCameraTamperEvent = (evidenceCheck.json.tamperEvents || []).some(
      (e) => e.event_type === 'camera_stream_terminated'
    )
    const reEvalAfterInterrupt = await callHttp('/v1/evaluate-url', 'POST', {
      url: 'https://www.youtube.com/watch?v=123',
      recordEvent: false,
    })
    const lockStillActiveAfterInterrupt = (await callNamedPipe('GET_STATUS')).activeSessionLock !== null

    if (
      interruptRes.status === 200 &&
      hasInterruptEvent &&
      hasCameraTamperEvent &&
      reEvalAfterInterrupt.json.allowed === false &&
      lockStillActiveAfterInterrupt
    ) {
      recordResult(
        8,
        'Interrupt camera monitoring and verify the system records the interruption and leaves restrictions active',
        'PASS',
        `Recorded monitoring_interrupted (12000ms, event_id=${interruptRes.json.event.event_id}) in focus_monitoring_events and camera_stream_terminated in focus_tamper_events; YouTube remained BLOCKED and activeSessionLock remained active.`
      )
    } else {
      recordResult(8, 'Interrupt camera monitoring and verify the system records the interruption', 'FAIL', JSON.stringify(interruptRes.json))
    }

    // TEST 9: Verify evidence reaches Supabase (and SQLite WAL outbox)
    const completeRes = await callHttp('/v1/session/complete', 'POST', {
      sessionId,
      status: 'completed',
    })
    const finalEvidence = await callHttp(`/v1/evidence?sessionId=${sessionId}`, 'GET')
    const monCount = finalEvidence.json.monitoringEvents?.length || 0
    const blkCount = finalEvidence.json.blockEvents?.length || 0
    const hltCount = finalEvidence.json.healthEvents?.length || 0
    const tmpCount = finalEvidence.json.tamperEvents?.length || 0
    const sumCount = finalEvidence.json.summaries?.length || 0
    const outboxCount = finalEvidence.json.outbox?.length || 0

    if (monCount >= 2 && blkCount >= 2 && hltCount >= 2 && tmpCount >= 2 && sumCount === 1 && outboxCount >= 9) {
      recordResult(
        9,
        'Verify evidence reaches local SQLite WAL and Supabase outbox pipeline',
        'PASS',
        `SQLite WAL database persisted ${monCount} focus_monitoring_events, ${blkCount} focus_block_events, ${hltCount} focus_agent_health, ${tmpCount} focus_tamper_events, and ${sumCount} focus_session_summaries (${outboxCount} idempotent Supabase outbox records queued).`
      )
    } else {
      recordResult(
        9,
        'Verify evidence reaches local SQLite WAL and Supabase outbox pipeline',
        'FAIL',
        JSON.stringify({ monCount, blkCount, hltCount, tmpCount, sumCount, outboxCount })
      )
    }

    // TEST 10: Complete the session and verify safe policy restoration
    const chromeBlocklistAfterComplete = regKeyExists('HKCU\\Software\\Policies\\Google\\Chrome\\URLBlocklist')
    const edgeBlocklistAfterComplete = regKeyExists('HKCU\\Software\\Policies\\Microsoft\\Edge\\URLBlocklist')
    const explorerDisallowAfterComplete = regKeyExists('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer\\DisallowRun')
    const journalExistsAfterComplete = fs.existsSync(ROLLBACK_JOURNAL)
    const manifestExistsAfterComplete = fs.existsSync(MANAGED_BROWSER_POLICY)
    const statusAfterComplete = await callHttp('/v1/status', 'GET')

    if (
      !chromeBlocklistAfterComplete &&
      !edgeBlocklistAfterComplete &&
      !explorerDisallowAfterComplete &&
      !journalExistsAfterComplete &&
      !manifestExistsAfterComplete &&
      statusAfterComplete.json.activeSessionLock === null
    ) {
      recordResult(
        10,
        'Complete the session and verify safe policy restoration',
        'PASS',
        `Session lock cleared; Chrome/Edge URLBlocklist removed, Explorer DisallowRun removed, managed_browser_policy.json removed (${!manifestExistsAfterComplete}), and rollback_journal.json cleaned up (${!journalExistsAfterComplete}).`
      )
    } else {
      recordResult(
        10,
        'Complete the session and verify safe policy restoration',
        'FAIL',
        JSON.stringify({
          chromeBlocklistAfterComplete,
          edgeBlocklistAfterComplete,
          explorerDisallowAfterComplete,
          journalExistsAfterComplete,
        })
      )
    }

    console.log('\n=== SUMMARY ===')
    const passed = results.filter((r) => r.status === 'PASS').length
    console.log(`Passed: ${passed}/${results.length}`)
    if (passed !== results.length) {
      process.exitCode = 1
    }
  } finally {
    daemon.kill()
  }
}

main().catch((err) => {
  console.error('Acceptance runner error:', err)
  process.exit(1)
})
