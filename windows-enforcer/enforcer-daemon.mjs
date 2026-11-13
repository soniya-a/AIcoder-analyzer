import { DatabaseSync } from 'node:sqlite'
import http from 'node:http'
import net from 'node:net'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const SERVICE_VERSION = '1.0.0-win-enforcer'
const HTTP_HOST = '127.0.0.1'
const HTTP_PORT = Number(process.env.ENFORCER_PORT || 49173)
const NAMED_PIPE_PATH = process.env.ENFORCER_PIPE || '\\\\.\\pipe\\AiCoderAnalyzerEnforcerV1'
const DATA_DIR = path.join(__dirname, 'data')
const DB_PATH = path.join(DATA_DIR, 'enforcer.sqlite')
const ROLLBACK_JOURNAL_PATH = path.join(DATA_DIR, 'rollback_journal.json')
const MANAGED_BROWSER_POLICY_PATH = path.join(DATA_DIR, 'managed_browser_policy.json')
const NATIVE_HOST_EXE = path.join(__dirname, 'AiCoderEnforcerHost.exe')

const SERVICE_START_HR = process.hrtime.bigint()

export const CRITICAL_PROTECTED_PROCESSES = new Set([
  'system',
  'idle',
  'registry',
  'smss.exe',
  'csrss.exe',
  'wininit.exe',
  'services.exe',
  'lsass.exe',
  'svchost.exe',
  'winlogon.exe',
  'explorer.exe',
  'dwm.exe',
  'taskhostw.exe',
  'sihost.exe',
  'fontdrvhost.exe',
  'ctfmon.exe',
  'conhost.exe',
  'runtimebroker.exe',
  'searchhost.exe',
  'startmenuexperiencehost.exe',
  'shellexperiencehost.exe',
  'securityhealthservice.exe',
  'msmpeng.exe',
  'audiodg.exe',
  'spoolsv.exe',
  'dllhost.exe',
  'wmiprvse.exe',
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'wt.exe',
  'node.exe',
  'code.exe',
  'antigravity.exe',
  'aicoderenforcerhost.exe',
  'chrome.exe',
  'msedge.exe',
])

export function isProtectedProcess(executableName) {
  if (!executableName || typeof executableName !== 'string') return true
  const base = path.win32.basename(executableName.trim()).toLowerCase()
  const withExe = base.endsWith('.exe') ? base : `${base}.exe`
  return CRITICAL_PROTECTED_PROCESSES.has(base) || CRITICAL_PROTECTED_PROCESSES.has(withExe)
}

function getMonotonicUptimeMs() {
  return Number((process.hrtime.bigint() - SERVICE_START_HR) / 1000000n)
}

fs.mkdirSync(DATA_DIR, { recursive: true })
const db = new DatabaseSync(DB_PATH)
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS active_policy_lock (
    lock_id INTEGER PRIMARY KEY CHECK (lock_id = 1),
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    policy_version INTEGER NOT NULL,
    policy_hash TEXT NOT NULL,
    policy_snapshot_json TEXT NOT NULL,
    locked_at_iso TEXT NOT NULL,
    locked_monotonic_ms INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL,
    enforcement_mode TEXT NOT NULL,
    active_layers_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS seq_counters (
    session_id TEXT NOT NULL,
    source_component TEXT NOT NULL,
    last_seq INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, source_component)
  );

  CREATE TABLE IF NOT EXISTS focus_monitoring_events (
    event_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    seq_no INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    policy_version INTEGER NOT NULL,
    source_component TEXT NOT NULL,
    confidence_score REAL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS focus_block_events (
    event_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    seq_no INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_identifier TEXT NOT NULL,
    executable_path TEXT,
    process_id INTEGER,
    enforcement_action TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    policy_version INTEGER NOT NULL,
    source_component TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS focus_agent_health (
    event_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_id TEXT,
    seq_no INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    service_version TEXT NOT NULL,
    extension_connected INTEGER NOT NULL DEFAULT 0,
    active_enforcement_layers_json TEXT NOT NULL DEFAULT '[]',
    monotonic_uptime_ms INTEGER NOT NULL DEFAULT 0,
    occurred_at TEXT NOT NULL,
    policy_version INTEGER NOT NULL DEFAULT 1,
    source_component TEXT NOT NULL DEFAULT 'windows_service',
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS focus_tamper_events (
    event_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_id TEXT,
    seq_no INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    description TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    policy_version INTEGER NOT NULL DEFAULT 1,
    source_component TEXT NOT NULL DEFAULT 'windows_service',
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS focus_session_summaries (
    session_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    status TEXT NOT NULL,
    policy_version INTEGER NOT NULL,
    policy_hash TEXT NOT NULL,
    policy_snapshot_json TEXT NOT NULL,
    total_duration_seconds INTEGER NOT NULL,
    verified_focused_seconds INTEGER NOT NULL,
    looking_away_seconds INTEGER NOT NULL,
    no_face_seconds INTEGER NOT NULL,
    unknown_person_seconds INTEGER NOT NULL,
    camera_unavailable_seconds INTEGER NOT NULL,
    monitoring_interrupted_seconds INTEGER NOT NULL,
    website_block_count INTEGER NOT NULL,
    application_block_count INTEGER NOT NULL,
    tamper_event_count INTEGER NOT NULL,
    insufficient_monitoring_data INTEGER NOT NULL,
    focus_percentage REAL,
    star_rating INTEGER,
    enforcement_layers_used_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS evidence_outbox (
    outbox_id TEXT PRIMARY KEY,
    table_name TEXT NOT NULL,
    session_id TEXT,
    payload_json TEXT NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0,
    sync_attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    synced_at TEXT
  );
`)

function nextSeqNo(sessionId, sourceComponent) {
  const keySession = sessionId || 'global'
  const row = db
    .prepare('SELECT last_seq FROM seq_counters WHERE session_id = ? AND source_component = ?')
    .get(keySession, sourceComponent)
  const next = row ? Number(row.last_seq) + 1 : 1
  db.prepare(
    `INSERT INTO seq_counters (session_id, source_component, last_seq)
     VALUES (?, ?, ?)
     ON CONFLICT(session_id, source_component) DO UPDATE SET last_seq = excluded.last_seq`
  ).run(keySession, sourceComponent, next)
  return next
}

function enqueueOutbox(tableName, sessionId, payload) {
  const outboxId = payload.event_id || payload.session_id || crypto.randomUUID()
  db.prepare(
    `INSERT OR REPLACE INTO evidence_outbox (outbox_id, table_name, session_id, payload_json, synced, sync_attempts, created_at)
     VALUES (?, ?, ?, ?, 0, 0, ?)`
  ).run(outboxId, tableName, sessionId || null, JSON.stringify(payload), new Date().toISOString())
}

export function normalizeDomain(raw) {
  if (!raw || typeof raw !== 'string') return ''
  let cleaned = raw.trim().toLowerCase()
  try {
    if (cleaned.includes('://')) {
      cleaned = new URL(cleaned).hostname.toLowerCase()
    }
  } catch {
    // ignore URL parse error
  }
  cleaned = cleaned.replace(/^\*\./, '').replace(/^www\./, '').replace(/\/.*$/, '').replace(/:\d+$/, '')
  return cleaned
}

export function computeCanonicalPolicySnapshot(input) {
  const permittedDomains = Array.from(
    new Set(
      (Array.isArray(input.permittedDomains) ? input.permittedDomains : [])
        .map(normalizeDomain)
        .filter(Boolean)
    )
  ).sort()

  const blockedDomains = Array.from(
    new Set(
      (Array.isArray(input.blockedDomains) ? input.blockedDomains : [])
        .map(normalizeDomain)
        .filter(Boolean)
    )
  ).sort()

  const blockedApplications = (Array.isArray(input.blockedApplications) ? input.blockedApplications : [])
    .map((app) => {
      const exe = path.win32.basename(String(app.executable || '').trim()).toLowerCase()
      const normalizedExe = exe.endsWith('.exe') ? exe : `${exe}.exe`
      return {
        id: String(app.id || normalizedExe),
        name: String(app.name || normalizedExe),
        executable: normalizedExe,
        enabled: Boolean(app.enabled) && !isProtectedProcess(normalizedExe),
        mode: app.mode === 'detect_only' ? 'detect_only' : 'enforce_block',
      }
    })
    .filter((app) => app.executable !== '.exe')
    .sort((a, b) => a.executable.localeCompare(b.executable))

  const canonical = {
    userId: String(input.userId || '00000000-0000-4000-8000-000000000000'),
    sessionId: String(input.sessionId),
    policyVersion: Number(input.policyVersion || 1),
    defaultDeny: input.defaultDeny !== false,
    permittedDomains,
    blockedDomains,
    blockedApplications,
    durationSeconds: Math.max(10, Number(input.durationSeconds || 1500)),
    enforcementMode: String(input.enforcementMode || 'strict_enforced'),
  }

  const hash =
    'sha256:' +
    crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex')

  return { canonical, policyHash: hash }
}

// Registry & OS Policy Management with Rollback Journal
const REG_CHROME_POLICY = 'HKCU\\Software\\Policies\\Google\\Chrome'
const REG_EDGE_POLICY = 'HKCU\\Software\\Policies\\Microsoft\\Edge'
const REG_EXPLORER_POLICY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer'

function runRegCommand(args) {
  try {
    execFileSync('reg.exe', args, { stdio: 'pipe', windowsHide: true, timeout: 4000 })
    return true
  } catch {
    return false
  }
}

function regKeyExists(keyPath) {
  return runRegCommand(['query', keyPath])
}

function applyOsEnforcementPolicies(canonicalSnapshot, policyHash) {
  const activeLayers = ['windows_service_lock']

  const journal = {
    sessionId: canonicalSnapshot.sessionId,
    policyHash,
    appliedAt: new Date().toISOString(),
    chromePolicyExistedBefore: regKeyExists(REG_CHROME_POLICY),
    edgePolicyExistedBefore: regKeyExists(REG_EDGE_POLICY),
    explorerDisallowRunExistedBefore: regKeyExists(`${REG_EXPLORER_POLICY}\\DisallowRun`),
    managedRegistryPaths: [],
  }
  fs.writeFileSync(ROLLBACK_JOURNAL_PATH, JSON.stringify(journal, null, 2), 'utf8')

  // 1. Apply Chrome & Edge Managed Policies (HKCU)
  const allowlistDomains = [
    'localhost',
    '127.0.0.1',
    ...canonicalSnapshot.permittedDomains,
  ]

  const managedPolicyDocument = {
    sessionId: canonicalSnapshot.sessionId,
    policyVersion: canonicalSnapshot.policyVersion,
    policyHash,
    appliedAt: journal.appliedAt,
    chrome: {
      URLBlocklist: ['*', ...canonicalSnapshot.blockedDomains],
      URLAllowlist: allowlistDomains,
      IncognitoModeAvailability: 1,
      DnsOverHttpsMode: 'off',
    },
    edge: {
      URLBlocklist: ['*', ...canonicalSnapshot.blockedDomains],
      URLAllowlist: allowlistDomains,
      InPrivateModeAvailability: 1,
    },
    explorerDisallowRun: canonicalSnapshot.blockedApplications
      .filter((a) => a.enabled && a.mode === 'enforce_block' && !isProtectedProcess(a.executable))
      .map((a) => a.executable),
  }
  fs.writeFileSync(MANAGED_BROWSER_POLICY_PATH, JSON.stringify(managedPolicyDocument, null, 2), 'utf8')
  activeLayers.push('managed_browser_policy_manifest')

  let chromeOk = true
  chromeOk = runRegCommand(['add', `${REG_CHROME_POLICY}\\URLBlocklist`, '/v', '1', '/t', 'REG_SZ', '/d', '*', '/f']) && chromeOk
  canonicalSnapshot.blockedDomains.forEach((domain, idx) => {
    runRegCommand(['add', `${REG_CHROME_POLICY}\\URLBlocklist`, '/v', String(idx + 2), '/t', 'REG_SZ', '/d', domain, '/f'])
  })
  allowlistDomains.forEach((domain, idx) => {
    chromeOk =
      runRegCommand(['add', `${REG_CHROME_POLICY}\\URLAllowlist`, '/v', String(idx + 1), '/t', 'REG_SZ', '/d', domain, '/f']) &&
      chromeOk
  })
  runRegCommand(['add', REG_CHROME_POLICY, '/v', 'IncognitoModeAvailability', '/t', 'REG_DWORD', '/d', '1', '/f'])
  runRegCommand(['add', REG_CHROME_POLICY, '/v', 'DnsOverHttpsMode', '/t', 'REG_SZ', '/d', 'off', '/f'])
  runRegCommand(['add', REG_CHROME_POLICY, '/v', 'AiCoderPolicyHash', '/t', 'REG_SZ', '/d', policyHash, '/f'])

  let edgeOk = true
  edgeOk = runRegCommand(['add', `${REG_EDGE_POLICY}\\URLBlocklist`, '/v', '1', '/t', 'REG_SZ', '/d', '*', '/f']) && edgeOk
  allowlistDomains.forEach((domain, idx) => {
    edgeOk =
      runRegCommand(['add', `${REG_EDGE_POLICY}\\URLAllowlist`, '/v', String(idx + 1), '/t', 'REG_SZ', '/d', domain, '/f']) &&
      edgeOk
  })
  runRegCommand(['add', REG_EDGE_POLICY, '/v', 'InPrivateModeAvailability', '/t', 'REG_DWORD', '/d', '1', '/f'])
  runRegCommand(['add', REG_EDGE_POLICY, '/v', 'AiCoderPolicyHash', '/t', 'REG_SZ', '/d', policyHash, '/f'])

  if (chromeOk && regKeyExists(`${REG_CHROME_POLICY}\\URLBlocklist`)) {
    activeLayers.push('browser_policy_hkcu_chrome')
    journal.managedRegistryPaths.push(`${REG_CHROME_POLICY}\\URLBlocklist`, `${REG_CHROME_POLICY}\\URLAllowlist`)
  }
  if (edgeOk && regKeyExists(`${REG_EDGE_POLICY}\\URLBlocklist`)) {
    activeLayers.push('browser_policy_hkcu_edge')
    journal.managedRegistryPaths.push(`${REG_EDGE_POLICY}\\URLBlocklist`, `${REG_EDGE_POLICY}\\URLAllowlist`)
  }

  // 2. Apply Windows Explorer DisallowRun policy for enforce_block apps
  const enforcedApps = canonicalSnapshot.blockedApplications.filter(
    (a) => a.enabled && a.mode === 'enforce_block' && !isProtectedProcess(a.executable)
  )
  if (enforcedApps.length > 0) {
    const disallowKey = `${REG_EXPLORER_POLICY}\\DisallowRun`
    const okExplorer = runRegCommand(['add', REG_EXPLORER_POLICY, '/v', 'DisallowRun', '/t', 'REG_DWORD', '/d', '1', '/f'])
    enforcedApps.forEach((app, idx) => {
      runRegCommand(['add', disallowKey, '/v', String(idx + 1), '/t', 'REG_SZ', '/d', app.executable, '/f'])
    })
    if (okExplorer && regKeyExists(disallowKey)) {
      activeLayers.push('explorer_disallow_run')
      journal.managedRegistryPaths.push(disallowKey)
    }
  }

  if (fs.existsSync(NATIVE_HOST_EXE)) {
    activeLayers.push('process_watcher_win32')
  }

  fs.writeFileSync(ROLLBACK_JOURNAL_PATH, JSON.stringify(journal, null, 2), 'utf8')
  return activeLayers
}

export function rollbackOsEnforcementPolicies() {
  const restoredLayers = []

  // Remove our URLBlocklist / URLAllowlist and policy markers in Chrome & Edge
  if (regKeyExists(`${REG_CHROME_POLICY}\\URLBlocklist`)) {
    runRegCommand(['delete', `${REG_CHROME_POLICY}\\URLBlocklist`, '/f'])
    restoredLayers.push('browser_policy_hkcu_chrome_blocklist_removed')
  }
  if (regKeyExists(`${REG_CHROME_POLICY}\\URLAllowlist`)) {
    runRegCommand(['delete', `${REG_CHROME_POLICY}\\URLAllowlist`, '/f'])
  }
  runRegCommand(['delete', REG_CHROME_POLICY, '/v', 'IncognitoModeAvailability', '/f'])
  runRegCommand(['delete', REG_CHROME_POLICY, '/v', 'DnsOverHttpsMode', '/f'])
  runRegCommand(['delete', REG_CHROME_POLICY, '/v', 'AiCoderPolicyHash', '/f'])

  if (regKeyExists(`${REG_EDGE_POLICY}\\URLBlocklist`)) {
    runRegCommand(['delete', `${REG_EDGE_POLICY}\\URLBlocklist`, '/f'])
    restoredLayers.push('browser_policy_hkcu_edge_blocklist_removed')
  }
  if (regKeyExists(`${REG_EDGE_POLICY}\\URLAllowlist`)) {
    runRegCommand(['delete', `${REG_EDGE_POLICY}\\URLAllowlist`, '/f'])
  }
  runRegCommand(['delete', REG_EDGE_POLICY, '/v', 'InPrivateModeAvailability', '/f'])
  runRegCommand(['delete', REG_EDGE_POLICY, '/v', 'AiCoderPolicyHash', '/f'])

  if (regKeyExists(`${REG_EXPLORER_POLICY}\\DisallowRun`)) {
    runRegCommand(['delete', `${REG_EXPLORER_POLICY}\\DisallowRun`, '/f'])
    runRegCommand(['delete', REG_EXPLORER_POLICY, '/v', 'DisallowRun', '/f'])
    restoredLayers.push('explorer_disallow_run_removed')
  }

  if (fs.existsSync(MANAGED_BROWSER_POLICY_PATH)) {
    try {
      fs.unlinkSync(MANAGED_BROWSER_POLICY_PATH)
      restoredLayers.push('managed_browser_policy_manifest_removed')
    } catch {
      // ignore
    }
  }

  if (fs.existsSync(ROLLBACK_JOURNAL_PATH)) {
    try {
      fs.unlinkSync(ROLLBACK_JOURNAL_PATH)
    } catch {
      // ignore
    }
  }

  return restoredLayers
}

// Crash recovery on startup: if there is an orphaned rollback_journal.json and no active_policy_lock, restore cleanly
function reconcileStartupState() {
  const activeLock = getActiveLock()
  if (!activeLock && fs.existsSync(ROLLBACK_JOURNAL_PATH)) {
    rollbackOsEnforcementPolicies()
  } else if (activeLock) {
    // Re-verify OS enforcement policies are intact after service restart
    applyOsEnforcementPolicies(activeLock.snapshot, activeLock.policyHash)
    recordAgentHealth({
      userId: activeLock.userId,
      sessionId: activeLock.sessionId,
      eventType: 'service_restarted',
      extensionConnected: true,
      activeEnforcementLayers: activeLock.activeLayers,
      policyVersion: activeLock.policyVersion,
      metadata: { reason: 'reconciled_active_session_lock_on_startup' },
    })
  }
}

function getActiveLock() {
  const row = db.prepare('SELECT * FROM active_policy_lock WHERE lock_id = 1').get()
  if (!row) return null
  const snapshot = JSON.parse(row.policy_snapshot_json)
  const activeLayers = JSON.parse(row.active_layers_json)
  const elapsedMs = Math.max(0, getMonotonicUptimeMs() - Number(row.locked_monotonic_ms))
  const remainingSeconds = Math.max(0, Math.ceil(Number(row.duration_seconds) - elapsedMs / 1000))
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    policyVersion: Number(row.policy_version),
    policyHash: row.policy_hash,
    snapshot,
    lockedAtIso: row.locked_at_iso,
    lockedMonotonicMs: Number(row.locked_monotonic_ms),
    durationSeconds: Number(row.duration_seconds),
    remainingSeconds,
    enforcementMode: row.enforcement_mode,
    activeLayers,
  }
}

function recordMonitoringEvent(params) {
  const eventId = params.eventId || crypto.randomUUID()
  const sourceComponent = params.sourceComponent || 'mediapipe_camera'
  const seqNo = nextSeqNo(params.sessionId, sourceComponent)
  const occurredAt = params.occurredAt || new Date().toISOString()
  const policyVersion = Number(params.policyVersion || 1)
  const confidenceScore = params.confidenceScore != null ? Number(params.confidenceScore) : null
  const durationMs = Math.max(0, Number(params.durationMs || 0))
  const metadata = params.metadata || {}

  db.prepare(
    `INSERT INTO focus_monitoring_events
     (event_id, user_id, session_id, seq_no, event_type, occurred_at, policy_version, source_component, confidence_score, duration_ms, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    eventId,
    params.userId,
    params.sessionId,
    seqNo,
    params.eventType,
    occurredAt,
    policyVersion,
    sourceComponent,
    confidenceScore,
    durationMs,
    JSON.stringify(metadata)
  )

  const rowPayload = {
    event_id: eventId,
    user_id: params.userId,
    session_id: params.sessionId,
    seq_no: seqNo,
    event_type: params.eventType,
    occurred_at: occurredAt,
    policy_version: policyVersion,
    source_component: sourceComponent,
    confidence_score: confidenceScore,
    duration_ms: durationMs,
    metadata,
  }
  enqueueOutbox('focus_monitoring_events', params.sessionId, rowPayload)
  return rowPayload
}

function recordBlockEvent(params) {
  const eventId = params.eventId || crypto.randomUUID()
  const sourceComponent = params.sourceComponent || 'windows_service'
  const seqNo = nextSeqNo(params.sessionId, sourceComponent)
  const occurredAt = params.occurredAt || new Date().toISOString()
  const policyVersion = Number(params.policyVersion || 1)
  const metadata = params.metadata || {}

  db.prepare(
    `INSERT INTO focus_block_events
     (event_id, user_id, session_id, seq_no, event_type, target_type, target_identifier, executable_path, process_id, enforcement_action, occurred_at, policy_version, source_component, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    eventId,
    params.userId,
    params.sessionId,
    seqNo,
    params.eventType,
    params.targetType,
    params.targetIdentifier,
    params.executablePath || null,
    params.processId != null ? Number(params.processId) : null,
    params.enforcementAction,
    occurredAt,
    policyVersion,
    sourceComponent,
    JSON.stringify(metadata)
  )

  const rowPayload = {
    event_id: eventId,
    user_id: params.userId,
    session_id: params.sessionId,
    seq_no: seqNo,
    event_type: params.eventType,
    target_type: params.targetType,
    target_identifier: params.targetIdentifier,
    executable_path: params.executablePath || null,
    process_id: params.processId != null ? Number(params.processId) : null,
    enforcement_action: params.enforcementAction,
    occurred_at: occurredAt,
    policy_version: policyVersion,
    source_component: sourceComponent,
    metadata,
  }
  enqueueOutbox('focus_block_events', params.sessionId, rowPayload)
  return rowPayload
}

function recordAgentHealth(params) {
  const eventId = params.eventId || crypto.randomUUID()
  const sourceComponent = params.sourceComponent || 'windows_service'
  const seqNo = nextSeqNo(params.sessionId || 'global', sourceComponent)
  const occurredAt = params.occurredAt || new Date().toISOString()
  const policyVersion = Number(params.policyVersion || 1)
  const layers = Array.isArray(params.activeEnforcementLayers) ? params.activeEnforcementLayers : []
  const uptimeMs = getMonotonicUptimeMs()
  const metadata = params.metadata || {}

  db.prepare(
    `INSERT INTO focus_agent_health
     (event_id, user_id, session_id, seq_no, event_type, service_version, extension_connected, active_enforcement_layers_json, monotonic_uptime_ms, occurred_at, policy_version, source_component, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    eventId,
    params.userId,
    params.sessionId || null,
    seqNo,
    params.eventType,
    SERVICE_VERSION,
    params.extensionConnected ? 1 : 0,
    JSON.stringify(layers),
    uptimeMs,
    occurredAt,
    policyVersion,
    sourceComponent,
    JSON.stringify(metadata)
  )

  const rowPayload = {
    event_id: eventId,
    user_id: params.userId,
    session_id: params.sessionId || null,
    seq_no: seqNo,
    event_type: params.eventType,
    service_version: SERVICE_VERSION,
    extension_connected: Boolean(params.extensionConnected),
    active_enforcement_layers: layers,
    monotonic_uptime_ms: uptimeMs,
    occurred_at: occurredAt,
    policy_version: policyVersion,
    source_component: sourceComponent,
    metadata,
  }
  enqueueOutbox('focus_agent_health', params.sessionId, rowPayload)
  return rowPayload
}

function recordTamperEvent(params) {
  const eventId = params.eventId || crypto.randomUUID()
  const sourceComponent = params.sourceComponent || 'windows_service'
  const seqNo = nextSeqNo(params.sessionId || 'global', sourceComponent)
  const occurredAt = params.occurredAt || new Date().toISOString()
  const policyVersion = Number(params.policyVersion || 1)
  const severity = params.severity || 'warning'
  const metadata = params.metadata || {}

  db.prepare(
    `INSERT INTO focus_tamper_events
     (event_id, user_id, session_id, seq_no, event_type, severity, description, occurred_at, policy_version, source_component, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    eventId,
    params.userId,
    params.sessionId || null,
    seqNo,
    params.eventType,
    severity,
    params.description,
    occurredAt,
    policyVersion,
    sourceComponent,
    JSON.stringify(metadata)
  )

  const rowPayload = {
    event_id: eventId,
    user_id: params.userId,
    session_id: params.sessionId || null,
    seq_no: seqNo,
    event_type: params.eventType,
    severity,
    description: params.description,
    occurred_at: occurredAt,
    policy_version: policyVersion,
    source_component: sourceComponent,
    metadata,
  }
  enqueueOutbox('focus_tamper_events', params.sessionId, rowPayload)
  return rowPayload
}

// Website evaluation against locked default-deny policy
export function evaluateWebsiteUrl(rawUrl, snapshot) {
  const domain = normalizeDomain(rawUrl)
  if (!domain) {
    return { allowed: false, reason: 'invalid_url', domain: '' }
  }
  if (domain === 'localhost' || domain === '127.0.0.1') {
    return { allowed: true, reason: 'loopback_allowed', domain }
  }

  const matchesDomainRule = (candidate, ruleDomain) =>
    candidate === ruleDomain || candidate.endsWith(`.${ruleDomain}`)

  // Explicit blocked domain check takes priority
  for (const blocked of snapshot.blockedDomains || []) {
    if (matchesDomainRule(domain, blocked)) {
      return { allowed: false, reason: 'explicit_blocked_domain', matchedRule: blocked, domain }
    }
  }

  // Permitted domain check
  for (const permitted of snapshot.permittedDomains || []) {
    if (matchesDomainRule(domain, permitted)) {
      return { allowed: true, reason: 'explicit_permitted_domain', matchedRule: permitted, domain }
    }
  }

  if (snapshot.defaultDeny !== false) {
    return { allowed: false, reason: 'default_deny_unapproved_site', domain }
  }

  return { allowed: true, reason: 'allow_by_default', domain }
}

// Process monitoring & application blocking
const seenDetectedPids = new Set()

function scanAndEnforceProcesses() {
  const activeLock = getActiveLock()
  if (!activeLock) {
    seenDetectedPids.clear()
    return []
  }

  const rules = (activeLock.snapshot.blockedApplications || []).filter((r) => r.enabled)
  if (rules.length === 0 || !fs.existsSync(NATIVE_HOST_EXE)) {
    return []
  }

  let procList = []
  try {
    const stdout = execFileSync(NATIVE_HOST_EXE, ['--list-processes'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    })
    procList = JSON.parse(stdout.trim())
  } catch {
    return []
  }

  const actionsTaken = []
  for (const proc of procList) {
    const exeLower = String(proc.executable || '').toLowerCase()
    if (!exeLower || proc.protected || isProtectedProcess(exeLower)) {
      continue
    }

    const matchingRule = rules.find((r) => r.executable.toLowerCase() === exeLower)
    if (!matchingRule) continue

    const pidKey = `${activeLock.sessionId}:${proc.pid}:${exeLower}`
    if (matchingRule.mode === 'detect_only') {
      if (!seenDetectedPids.has(pidKey)) {
        seenDetectedPids.add(pidKey)
        const ev = recordBlockEvent({
          userId: activeLock.userId,
          sessionId: activeLock.sessionId,
          eventType: 'application_detected',
          targetType: 'application',
          targetIdentifier: matchingRule.executable,
          executablePath: proc.path || matchingRule.executable,
          processId: proc.pid,
          enforcementAction: 'detected_only',
          policyVersion: activeLock.policyVersion,
          sourceComponent: 'windows_service',
          metadata: { ruleName: matchingRule.name, mode: 'detect_only' },
        })
        actionsTaken.push(ev)
      }
    } else {
      // enforce_block mode: invoke native Win32 CloseMainWindow -> Terminate
      try {
        const resRaw = execFileSync(NATIVE_HOST_EXE, ['--enforce-process', String(proc.pid)], {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 4000,
        })
        const resObj = JSON.parse(resRaw.trim())
        if (resObj.ok) {
          const ev = recordBlockEvent({
            userId: activeLock.userId,
            sessionId: activeLock.sessionId,
            eventType: 'application_blocked',
            targetType: 'application',
            targetIdentifier: matchingRule.executable,
            executablePath: proc.path || matchingRule.executable,
            processId: proc.pid,
            enforcementAction: resObj.action === 'wm_close_sent' ? 'wm_close_sent' : 'terminated',
            policyVersion: activeLock.policyVersion,
            sourceComponent: 'windows_service',
            metadata: { ruleName: matchingRule.name, mode: 'enforce_block', nativeResult: resObj },
          })
          actionsTaken.push(ev)
        }
      } catch {
        // process may have already exited
      }
    }
  }

  return actionsTaken
}

// Check if registry policy was tampered with during an active session
function verifyRegistryPolicyIntegrity() {
  const activeLock = getActiveLock()
  if (!activeLock) return
  if (activeLock.activeLayers.includes('browser_policy_hkcu_chrome')) {
    if (!regKeyExists(`${REG_CHROME_POLICY}\\URLBlocklist`)) {
      recordTamperEvent({
        userId: activeLock.userId,
        sessionId: activeLock.sessionId,
        eventType: 'browser_policy_tampered',
        severity: 'critical',
        description: 'Chrome URLBlocklist registry key was removed during active session; re-applying.',
        policyVersion: activeLock.policyVersion,
        sourceComponent: 'windows_service',
      })
      applyOsEnforcementPolicies(activeLock.snapshot, activeLock.policyHash)
    }
  }
}

// Idempotent Supabase Outbox Synchronization
async function syncOutboxToSupabase({ supabaseUrl, supabaseAnonKey, accessToken } = {}) {
  const targetUrl = supabaseUrl || process.env.VITE_SUPABASE_URL
  const targetKey =
    supabaseAnonKey ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY

  const pendingRows = db
    .prepare('SELECT * FROM evidence_outbox WHERE synced = 0 ORDER BY created_at ASC LIMIT 100')
    .all()

  if (!targetUrl || !targetKey || !accessToken) {
    return {
      attempted: 0,
      synced: 0,
      pending: pendingRows.length,
      reason: 'missing_supabase_credentials_or_jwt',
    }
  }

  let syncedCount = 0
  for (const item of pendingRows) {
    try {
      const payload = JSON.parse(item.payload_json)
      const conflictCols =
        item.table_name === 'focus_session_summaries'
          ? 'session_id'
          : 'event_id'
      const endpoint = `${targetUrl.replace(/\/$/, '')}/rest/v1/${item.table_name}?on_conflict=${conflictCols}`
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          apikey: targetKey,
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(payload),
      })

      if (response.ok || response.status === 409) {
        db.prepare(
          'UPDATE evidence_outbox SET synced = 1, sync_attempts = sync_attempts + 1, synced_at = ?, last_error = NULL WHERE outbox_id = ?'
        ).run(new Date().toISOString(), item.outbox_id)
        syncedCount += 1
      } else {
        const errText = await response.text()
        db.prepare(
          'UPDATE evidence_outbox SET sync_attempts = sync_attempts + 1, last_error = ? WHERE outbox_id = ?'
        ).run(`HTTP ${response.status}: ${errText.slice(0, 200)}`, item.outbox_id)
      }
    } catch (err) {
      db.prepare(
        'UPDATE evidence_outbox SET sync_attempts = sync_attempts + 1, last_error = ? WHERE outbox_id = ?'
      ).run(String(err.message || err).slice(0, 200), item.outbox_id)
    }
  }

  const remaining = db.prepare('SELECT COUNT(*) AS cnt FROM evidence_outbox WHERE synced = 0').get().cnt
  return {
    attempted: pendingRows.length,
    synced: syncedCount,
    pending: Number(remaining),
  }
}

// Compute accurate session summary (never counting missing/interrupted monitoring as focused time)
function computeAndStoreSessionSummary(activeLock, body = {}) {
  const sessionId = activeLock.sessionId
  const monRows = db
    .prepare('SELECT event_type, duration_ms FROM focus_monitoring_events WHERE session_id = ?')
    .all(sessionId)

  let verifiedFocusedMs = 0
  let lookingAwayMs = 0
  let noFaceMs = 0
  let unknownPersonMs = 0
  let cameraUnavailableMs = 0
  let monitoringInterruptedMs = 0

  for (const r of monRows) {
    const d = Math.max(0, Number(r.duration_ms || 0))
    if (r.event_type === 'owner_verified') verifiedFocusedMs += d
    else if (r.event_type === 'looking_away') lookingAwayMs += d
    else if (r.event_type === 'no_face') noFaceMs += d
    else if (r.event_type === 'unknown_person') unknownPersonMs += d
    else if (r.event_type === 'camera_unavailable') cameraUnavailableMs += d
    else if (r.event_type === 'monitoring_interrupted') monitoringInterruptedMs += d
  }

  // Merge with explicit telemetry seconds if provided by dashboard, while never allowing interrupted/unavailable to inflate focused seconds
  const verifiedFocusedSeconds =
    body.verifiedFocusedSeconds != null
      ? Math.max(0, Number(body.verifiedFocusedSeconds))
      : Math.round(verifiedFocusedMs / 1000)
  const lookingAwaySeconds =
    body.lookingAwaySeconds != null
      ? Math.max(0, Number(body.lookingAwaySeconds))
      : Math.round(lookingAwayMs / 1000)
  const noFaceSeconds =
    body.noFaceSeconds != null
      ? Math.max(0, Number(body.noFaceSeconds))
      : Math.round(noFaceMs / 1000)
  const unknownPersonSeconds =
    body.unknownPersonSeconds != null
      ? Math.max(0, Number(body.unknownPersonSeconds))
      : Math.round(unknownPersonMs / 1000)
  const cameraUnavailableSeconds =
    body.cameraUnavailableSeconds != null
      ? Math.max(0, Number(body.cameraUnavailableSeconds))
      : Math.round(cameraUnavailableMs / 1000)
  const monitoringInterruptedSeconds =
    body.monitoringInterruptedSeconds != null
      ? Math.max(0, Number(body.monitoringInterruptedSeconds))
      : Math.round(monitoringInterruptedMs / 1000)

  const totalDurationSeconds = Math.max(
    1,
    Number(
      body.totalDurationSeconds ||
        verifiedFocusedSeconds +
          lookingAwaySeconds +
          noFaceSeconds +
          unknownPersonSeconds +
          cameraUnavailableSeconds +
          monitoringInterruptedSeconds ||
        1
    )
  )

  const websiteBlockCount = Number(
    db
      .prepare("SELECT COUNT(*) AS cnt FROM focus_block_events WHERE session_id = ? AND target_type = 'website'")
      .get(sessionId).cnt
  )
  const applicationBlockCount = Number(
    db
      .prepare("SELECT COUNT(*) AS cnt FROM focus_block_events WHERE session_id = ? AND target_type = 'application'")
      .get(sessionId).cnt
  )
  const tamperEventCount = Number(
    db.prepare('SELECT COUNT(*) AS cnt FROM focus_tamper_events WHERE session_id = ?').get(sessionId).cnt
  )

  const activeCameraObservedSeconds =
    verifiedFocusedSeconds + lookingAwaySeconds + noFaceSeconds + unknownPersonSeconds

  const insufficientMonitoringData = activeCameraObservedSeconds <= 0
  const focusPercentage = insufficientMonitoringData
    ? null
    : Number(((verifiedFocusedSeconds / totalDurationSeconds) * 100).toFixed(2))

  let starRating = null
  if (!insufficientMonitoringData && focusPercentage !== null) {
    if (focusPercentage >= 90) starRating = 5
    else if (focusPercentage >= 75) starRating = 4
    else if (focusPercentage >= 60) starRating = 3
    else if (focusPercentage >= 40) starRating = 2
    else starRating = 1
  }

  const endedAt = new Date().toISOString()
  const status = body.status === 'abandoned' ? 'abandoned' : 'completed'

  const summaryPayload = {
    session_id: sessionId,
    user_id: activeLock.userId,
    started_at: activeLock.lockedAtIso,
    ended_at: endedAt,
    status,
    policy_version: activeLock.policyVersion,
    policy_hash: activeLock.policyHash,
    policy_snapshot: activeLock.snapshot,
    total_duration_seconds: totalDurationSeconds,
    verified_focused_seconds: verifiedFocusedSeconds,
    looking_away_seconds: lookingAwaySeconds,
    no_face_seconds: noFaceSeconds,
    unknown_person_seconds: unknownPersonSeconds,
    camera_unavailable_seconds: cameraUnavailableSeconds,
    monitoring_interrupted_seconds: monitoringInterruptedSeconds,
    website_block_count: websiteBlockCount,
    application_block_count: applicationBlockCount,
    tamper_event_count: tamperEventCount,
    insufficient_monitoring_data: insufficientMonitoringData,
    focus_percentage: focusPercentage,
    star_rating: starRating,
    enforcement_layers_used: activeLock.activeLayers,
    updated_at: endedAt,
  }

  db.prepare(
    `INSERT OR REPLACE INTO focus_session_summaries
     (session_id, user_id, started_at, ended_at, status, policy_version, policy_hash, policy_snapshot_json,
      total_duration_seconds, verified_focused_seconds, looking_away_seconds, no_face_seconds, unknown_person_seconds,
      camera_unavailable_seconds, monitoring_interrupted_seconds, website_block_count, application_block_count,
      tamper_event_count, insufficient_monitoring_data, focus_percentage, star_rating, enforcement_layers_used_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    summaryPayload.session_id,
    summaryPayload.user_id,
    summaryPayload.started_at,
    summaryPayload.ended_at,
    summaryPayload.status,
    summaryPayload.policy_version,
    summaryPayload.policy_hash,
    JSON.stringify(summaryPayload.policy_snapshot),
    summaryPayload.total_duration_seconds,
    summaryPayload.verified_focused_seconds,
    summaryPayload.looking_away_seconds,
    summaryPayload.no_face_seconds,
    summaryPayload.unknown_person_seconds,
    summaryPayload.camera_unavailable_seconds,
    summaryPayload.monitoring_interrupted_seconds,
    summaryPayload.website_block_count,
    summaryPayload.application_block_count,
    summaryPayload.tamper_event_count,
    summaryPayload.insufficient_monitoring_data ? 1 : 0,
    summaryPayload.focus_percentage,
    summaryPayload.star_rating,
    JSON.stringify(summaryPayload.enforcement_layers_used),
    summaryPayload.updated_at
  )

  enqueueOutbox('focus_session_summaries', sessionId, summaryPayload)
  return summaryPayload
}

// Unified Command Router (shared by HTTP Bridge and Windows Named Pipe)
export async function handleEnforcerAction(action, body = {}) {
  if (action === 'GET_STATUS') {
    const activeLock = getActiveLock()
    const outboxPending = db.prepare('SELECT COUNT(*) AS cnt FROM evidence_outbox WHERE synced = 0').get().cnt
    const counts = {
      monitoringEvents: db.prepare('SELECT COUNT(*) AS cnt FROM focus_monitoring_events').get().cnt,
      blockEvents: db.prepare('SELECT COUNT(*) AS cnt FROM focus_block_events').get().cnt,
      healthEvents: db.prepare('SELECT COUNT(*) AS cnt FROM focus_agent_health').get().cnt,
      tamperEvents: db.prepare('SELECT COUNT(*) AS cnt FROM focus_tamper_events').get().cnt,
      summaries: db.prepare('SELECT COUNT(*) AS cnt FROM focus_session_summaries').get().cnt,
      outboxPending: Number(outboxPending),
    }
    return {
      status: 200,
      payload: {
        ok: true,
        serviceRunning: true,
        serviceVersion: SERVICE_VERSION,
        pid: process.pid,
        namedPipe: NAMED_PIPE_PATH,
        httpPort: HTTP_PORT,
        monotonicUptimeMs: getMonotonicUptimeMs(),
        activeSessionLock: activeLock,
        protectedProcessCount: CRITICAL_PROTECTED_PROCESSES.size,
        counts,
      },
    }
  }

  if (action === 'LOCK_FOCUS_SESSION') {
    if (!body.sessionId) {
      return { status: 400, payload: { ok: false, error: 'sessionId is required' } }
    }
    const existingLock = getActiveLock()
    const { canonical, policyHash } = computeCanonicalPolicySnapshot(body)

    if (existingLock && existingLock.sessionId !== canonical.sessionId) {
      return {
        status: 409,
        payload: {
          ok: false,
          code: 'SESSION_ALREADY_ACTIVE',
          error: `Another focus session (${existingLock.sessionId}) is already locked. It must be completed before a new session can start.`,
          activeSessionLock: existingLock,
        },
      }
    }

    if (existingLock && existingLock.sessionId === canonical.sessionId) {
      if (existingLock.policyHash !== policyHash) {
        const tamper = recordTamperEvent({
          userId: existingLock.userId,
          sessionId: existingLock.sessionId,
          eventType: 'policy_mutation_attempt',
          severity: 'warning',
          description: `Rejected mid-session policy mutation attempt (expected ${existingLock.policyHash}, got ${policyHash}).`,
          policyVersion: existingLock.policyVersion,
          sourceComponent: 'windows_service',
          metadata: { attemptedPolicyHash: policyHash, lockedPolicyHash: existingLock.policyHash },
        })
        return {
          status: 409,
          payload: {
            ok: false,
            code: 'POLICY_LOCKED_IMMUTABLE',
            error: 'Active focus session policy is locked and cannot be mutated before completion.',
            tamperEvent: tamper,
            activeSessionLock: existingLock,
          },
        }
      }
      return {
        status: 200,
        payload: {
          ok: true,
          alreadyLocked: true,
          policyHash: existingLock.policyHash,
          policyVersion: existingLock.policyVersion,
          activeEnforcementLayers: existingLock.activeLayers,
          activeSessionLock: existingLock,
        },
      }
    }

    const activeLayers = applyOsEnforcementPolicies(canonical, policyHash)
    const nowIso = new Date().toISOString()
    const monotonicMs = getMonotonicUptimeMs()

    db.prepare(
      `INSERT OR REPLACE INTO active_policy_lock
       (lock_id, session_id, user_id, policy_version, policy_hash, policy_snapshot_json, locked_at_iso, locked_monotonic_ms, duration_seconds, enforcement_mode, active_layers_json)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      canonical.sessionId,
      canonical.userId,
      canonical.policyVersion,
      policyHash,
      JSON.stringify(canonical),
      nowIso,
      monotonicMs,
      canonical.durationSeconds,
      canonical.enforcementMode,
      JSON.stringify(activeLayers)
    )

    const healthEvent = recordAgentHealth({
      userId: canonical.userId,
      sessionId: canonical.sessionId,
      eventType: 'policy_locked',
      extensionConnected: Boolean(body.extensionConnected ?? true),
      activeEnforcementLayers: activeLayers,
      policyVersion: canonical.policyVersion,
      metadata: {
        policyHash,
        permittedCount: canonical.permittedDomains.length,
        blockedAppCount: canonical.blockedApplications.filter((a) => a.enabled).length,
      },
    })

    // Immediately scan running processes on lock
    const initialProcessBlocks = scanAndEnforceProcesses()

    return {
      status: 200,
      payload: {
        ok: true,
        sessionId: canonical.sessionId,
        policyVersion: canonical.policyVersion,
        policyHash,
        policySnapshot: canonical,
        activeEnforcementLayers: activeLayers,
        healthEvent,
        initialProcessBlocks,
      },
    }
  }

  if (action === 'MUTATE_POLICY') {
    const existingLock = getActiveLock()
    if (!existingLock) {
      return { status: 404, payload: { ok: false, error: 'No active locked session.' } }
    }
    const tamper = recordTamperEvent({
      userId: existingLock.userId,
      sessionId: existingLock.sessionId,
      eventType: 'policy_mutation_attempt',
      severity: 'warning',
      description:
        body.reason || 'Rejected attempt to modify permitted websites or blocked applications during an active session.',
      policyVersion: existingLock.policyVersion,
      sourceComponent: body.sourceComponent || 'dashboard_provider',
      metadata: { attemptedMutation: body.attemptedChanges || {} },
    })
    return {
      status: 409,
      payload: {
        ok: false,
        code: 'POLICY_LOCKED_IMMUTABLE',
        error: 'Active focus session policy is immutable. Attempt recorded in focus_tamper_events.',
        tamperEvent: tamper,
      },
    }
  }

  if (action === 'EVALUATE_URL') {
    const activeLock = getActiveLock()
    const snapshot = activeLock ? activeLock.snapshot : body.policySnapshot
    if (!snapshot) {
      return { status: 200, payload: { ok: true, allowed: true, reason: 'no_active_session' } }
    }
    const evaluation = evaluateWebsiteUrl(body.url, snapshot)
    let blockEvent = null
    if (!evaluation.allowed && body.recordEvent !== false && activeLock) {
      blockEvent = recordBlockEvent({
        userId: activeLock.userId,
        sessionId: activeLock.sessionId,
        eventType: 'website_blocked',
        targetType: 'website',
        targetIdentifier: evaluation.domain || String(body.url),
        enforcementAction: body.enforcementAction || 'blocked_browser_policy',
        policyVersion: activeLock.policyVersion,
        sourceComponent: body.sourceComponent || 'windows_service',
        metadata: {
          url: body.url,
          reason: evaluation.reason,
          matchedRule: evaluation.matchedRule || null,
        },
      })
    }
    return {
      status: 200,
      payload: {
        ok: true,
        ...evaluation,
        sessionId: activeLock?.sessionId || null,
        policyHash: activeLock?.policyHash || null,
        blockEvent,
      },
    }
  }

  if (action === 'RECORD_MONITORING_EVENT') {
    const activeLock = getActiveLock()
    const sessionId = body.sessionId || activeLock?.sessionId
    const userId = body.userId || activeLock?.userId || '00000000-0000-4000-8000-000000000000'
    if (!sessionId) {
      return { status: 400, payload: { ok: false, error: 'sessionId is required' } }
    }
    const ev = recordMonitoringEvent({
      ...body,
      userId,
      sessionId,
      policyVersion: body.policyVersion || activeLock?.policyVersion || 1,
    })

    if (body.eventType === 'monitoring_interrupted') {
      recordTamperEvent({
        userId,
        sessionId,
        eventType: 'camera_stream_terminated',
        severity: 'warning',
        description: body.metadata?.reason || 'Camera monitoring stream was interrupted during an active focus session.',
        policyVersion: activeLock?.policyVersion || 1,
        sourceComponent: body.sourceComponent || 'mediapipe_camera',
        metadata: body.metadata || {},
      })
    }

    return { status: 200, payload: { ok: true, event: ev } }
  }

  if (action === 'RECORD_BLOCK_EVENT') {
    const activeLock = getActiveLock()
    const sessionId = body.sessionId || activeLock?.sessionId
    const userId = body.userId || activeLock?.userId || '00000000-0000-4000-8000-000000000000'
    if (!sessionId) {
      return { status: 400, payload: { ok: false, error: 'sessionId is required' } }
    }
    const ev = recordBlockEvent({
      ...body,
      userId,
      sessionId,
      policyVersion: body.policyVersion || activeLock?.policyVersion || 1,
    })
    return { status: 200, payload: { ok: true, event: ev } }
  }

  if (action === 'RECORD_TAMPER_EVENT') {
    const activeLock = getActiveLock()
    const sessionId = body.sessionId || activeLock?.sessionId || null
    const userId = body.userId || activeLock?.userId || '00000000-0000-4000-8000-000000000000'
    const ev = recordTamperEvent({
      ...body,
      userId,
      sessionId,
      policyVersion: body.policyVersion || activeLock?.policyVersion || 1,
    })
    return { status: 200, payload: { ok: true, event: ev } }
  }

  if (action === 'SCAN_PROCESSES') {
    const events = scanAndEnforceProcesses()
    return { status: 200, payload: { ok: true, enforcedEvents: events } }
  }

  if (action === 'DELIBERATE_RECOVERY') {
    const activeLock = getActiveLock()
    if (activeLock && body.sessionId && String(body.sessionId) !== String(activeLock.sessionId)) {
      return {
        status: 403,
        payload: {
          ok: false,
          error: `Emergency recovery rejected: provided sessionId does not match active locked session.`,
        },
      }
    }
    const reason = String(body.reason || '').trim()
    const phraseConfirmed = Boolean(body.phraseConfirmed)
    if (reason.length < 8 || !phraseConfirmed) {
      return {
        status: 400,
        payload: {
          ok: false,
          error: 'Deliberate emergency recovery requires phrase confirmation and an audit reason (>= 8 chars).',
        },
      }
    }

    let summary = null
    if (activeLock) {
      recordTamperEvent({
        userId: activeLock.userId,
        sessionId: activeLock.sessionId,
        eventType: 'emergency_unlock_completed',
        severity: 'critical',
        description: `Deliberate emergency recovery executed: ${reason}`,
        policyVersion: activeLock.policyVersion,
        sourceComponent: 'windows_service',
        metadata: { reason, coolingOffSeconds: body.coolingOffSeconds || 15 },
      })
      summary = computeAndStoreSessionSummary(activeLock, { ...body, status: 'abandoned' })
    }

    const restoredLayers = rollbackOsEnforcementPolicies()
    db.prepare('DELETE FROM active_policy_lock WHERE lock_id = 1').run()
    seenDetectedPids.clear()

    if (activeLock) {
      recordAgentHealth({
        userId: activeLock.userId,
        sessionId: activeLock.sessionId,
        eventType: 'policy_restored',
        extensionConnected: true,
        activeEnforcementLayers: restoredLayers,
        policyVersion: activeLock.policyVersion,
        metadata: { trigger: 'deliberate_emergency_recovery', reason },
      })
    }

    return {
      status: 200,
      payload: {
        ok: true,
        restoredLayers,
        summary,
      },
    }
  }

  if (action === 'COMPLETE_FOCUS_SESSION') {
    const activeLock = getActiveLock()
    if (!activeLock) {
      const restoredLayers = rollbackOsEnforcementPolicies()
      return {
        status: 200,
        payload: { ok: true, alreadyUnlocked: true, restoredLayers },
      }
    }

    if (body.sessionId && String(body.sessionId) !== String(activeLock.sessionId)) {
      return {
        status: 403,
        payload: {
          ok: false,
          error: `Cannot complete session: provided sessionId '${body.sessionId}' does not match active locked session '${activeLock.sessionId}'.`,
        },
      }
    }

    const summary = computeAndStoreSessionSummary(activeLock, body)
    const restoredLayers = rollbackOsEnforcementPolicies()
    db.prepare('DELETE FROM active_policy_lock WHERE lock_id = 1').run()
    seenDetectedPids.clear()

    const healthEvent = recordAgentHealth({
      userId: activeLock.userId,
      sessionId: activeLock.sessionId,
      eventType: 'policy_restored',
      extensionConnected: Boolean(body.extensionConnected ?? true),
      activeEnforcementLayers: restoredLayers,
      policyVersion: activeLock.policyVersion,
      metadata: { trigger: 'session_complete', status: summary.status },
    })

    let syncResult = null
    if (body.accessToken) {
      syncResult = await syncOutboxToSupabase({
        supabaseUrl: body.supabaseUrl,
        supabaseAnonKey: body.supabaseAnonKey,
        accessToken: body.accessToken,
      })
    }

    return {
      status: 200,
      payload: {
        ok: true,
        summary,
        restoredLayers,
        healthEvent,
        syncResult,
      },
    }
  }

  if (action === 'GET_EVIDENCE') {
    const sessionId = body.sessionId
    const filterSql = sessionId ? 'WHERE session_id = ? ORDER BY seq_no ASC' : 'ORDER BY occurred_at DESC LIMIT 200'
    const args = sessionId ? [sessionId] : []

    const monitoringEvents = db.prepare(`SELECT * FROM focus_monitoring_events ${filterSql}`).all(...args)
    const blockEvents = db.prepare(`SELECT * FROM focus_block_events ${filterSql}`).all(...args)
    const healthEvents = db.prepare(`SELECT * FROM focus_agent_health ${filterSql}`).all(...args)
    const tamperEvents = db.prepare(`SELECT * FROM focus_tamper_events ${filterSql}`).all(...args)
    const summaries = sessionId
      ? db.prepare('SELECT * FROM focus_session_summaries WHERE session_id = ?').all(sessionId)
      : db.prepare('SELECT * FROM focus_session_summaries ORDER BY updated_at DESC LIMIT 50').all()
    const outbox = sessionId
      ? db.prepare('SELECT * FROM evidence_outbox WHERE session_id = ? ORDER BY created_at ASC').all(sessionId)
      : db.prepare('SELECT * FROM evidence_outbox ORDER BY created_at DESC LIMIT 200').all()

    return {
      status: 200,
      payload: {
        ok: true,
        monitoringEvents,
        blockEvents,
        healthEvents,
        tamperEvents,
        summaries,
        outbox,
      },
    }
  }

  if (action === 'SYNC_SUPABASE') {
    const syncResult = await syncOutboxToSupabase(body)
    return { status: 200, payload: { ok: true, ...syncResult } }
  }

  return { status: 404, payload: { ok: false, error: `Unknown action: ${action}` } }
}

// Start Loopback HTTP Server (127.0.0.1:49173) + Windows Named Pipe Server
const httpServer = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-AiCoder-Protocol, Authorization')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const urlObj = new URL(req.url || '/', `http://${HTTP_HOST}:${HTTP_PORT}`)
  const pathname = urlObj.pathname

  let body = {}
  if (req.method === 'POST') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    if (raw) {
      try {
        body = JSON.parse(raw)
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }))
        return
      }
    }
  } else if (req.method === 'GET') {
    for (const [k, v] of urlObj.searchParams.entries()) {
      body[k] = v
    }
  }

  const routeMap = {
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

  const action = routeMap[pathname] || body.action
  if (!action) {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: `Unknown endpoint ${pathname}` }))
    return
  }

  try {
    const result = await handleEnforcerAction(action, body)
    res.writeHead(result.status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(result.payload))
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: String(err.message || err) }))
  }
})

// Windows Named Pipe Server (\\.\pipe\AiCoderAnalyzerEnforcerV1)
const pipeServer = net.createServer((socket) => {
  let buffer = ''
  socket.on('data', async (chunk) => {
    buffer += chunk.toString('utf8')
    let idx
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      try {
        const msg = JSON.parse(line)
        const result = await handleEnforcerAction(msg.action, msg.payload || msg)
        socket.write(JSON.stringify({ id: msg.id || null, status: result.status, ...result.payload }) + '\n')
      } catch (err) {
        socket.write(JSON.stringify({ ok: false, error: String(err.message || err) }) + '\n')
      }
    }
  })
})

reconcileStartupState()

// Background Process Enforcement & Integrity Watchdog Loop
const processInterval = setInterval(() => {
  try {
    scanAndEnforceProcesses()
    verifyRegistryPolicyIntegrity()
  } catch {
    // ignore transient errors
  }
}, 1500)

// Periodic Service Heartbeat every 10s when a session is active
const heartbeatInterval = setInterval(() => {
  const activeLock = getActiveLock()
  if (activeLock) {
    recordAgentHealth({
      userId: activeLock.userId,
      sessionId: activeLock.sessionId,
      eventType: 'service_heartbeat',
      extensionConnected: true,
      activeEnforcementLayers: activeLock.activeLayers,
      policyVersion: activeLock.policyVersion,
      metadata: { remainingSeconds: activeLock.remainingSeconds },
    })
  }
}, 10000)

processInterval.unref()
heartbeatInterval.unref()

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  httpServer.listen(HTTP_PORT, HTTP_HOST, () => {
    console.log(`[AiCoderEnforcer] Loopback HTTP listening on http://${HTTP_HOST}:${HTTP_PORT}`)
  })

  pipeServer.on('error', () => {
    // Named pipe might already be bound if another instance is running
  })
  pipeServer.listen(NAMED_PIPE_PATH, () => {
    console.log(`[AiCoderEnforcer] Windows Named Pipe listening on ${NAMED_PIPE_PATH}`)
  })
}

