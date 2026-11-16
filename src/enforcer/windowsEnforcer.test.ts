import { describe, expect, it } from 'vitest'
import {
  CRITICAL_PROTECTED_PROCESSES,
  computeCanonicalPolicySnapshot,
  evaluateWebsiteUrl,
  handleEnforcerAction,
  isProtectedProcess,
} from '../../windows-enforcer/enforcer-daemon.mjs'

describe('Windows Security & Enforcement Engine', () => {
  it('protects critical Windows system and development processes from termination', () => {
    expect(CRITICAL_PROTECTED_PROCESSES.size).toBeGreaterThanOrEqual(25)
    expect(isProtectedProcess('explorer.exe')).toBe(true)
    expect(isProtectedProcess('C:\\Windows\\System32\\svchost.exe')).toBe(true)
    expect(isProtectedProcess('csrss.exe')).toBe(true)
    expect(isProtectedProcess('lsass.exe')).toBe(true)
    expect(isProtectedProcess('winlogon.exe')).toBe(true)
    expect(isProtectedProcess('Code.exe')).toBe(true)
    expect(isProtectedProcess('node.exe')).toBe(true)

    // Distracting / test target executables are not protected
    expect(isProtectedProcess('Discord.exe')).toBe(false)
    expect(isProtectedProcess('steam.exe')).toBe(false)
    expect(isProtectedProcess('notepad.exe')).toBe(false)
  })

  it('computes a deterministic canonical SHA-256 policy hash regardless of input order', () => {
    const first = computeCanonicalPolicySnapshot({
      userId: '00000000-0000-4000-8000-000000000101',
      sessionId: '00000000-0000-4000-8000-000000000901',
      policyVersion: 1,
      defaultDeny: true,
      permittedDomains: ['https://www.github.com/torvalds', 'developer.mozilla.org'],
      blockedDomains: ['instagram.com', 'youtube.com'],
      blockedApplications: [
        { id: '1', name: 'Discord', executable: 'Discord.exe', enabled: true, mode: 'enforce_block' },
        { id: '2', name: 'Explorer', executable: 'explorer.exe', enabled: true, mode: 'enforce_block' },
      ],
      durationSeconds: 1500,
    })

    const second = computeCanonicalPolicySnapshot({
      userId: '00000000-0000-4000-8000-000000000101',
      sessionId: '00000000-0000-4000-8000-000000000901',
      policyVersion: 1,
      defaultDeny: true,
      permittedDomains: ['developer.mozilla.org', 'github.com'],
      blockedDomains: ['youtube.com', 'instagram.com'],
      blockedApplications: [
        { id: '2', name: 'Explorer', executable: 'explorer.exe', enabled: true, mode: 'enforce_block' },
        { id: '1', name: 'Discord', executable: 'Discord.exe', enabled: true, mode: 'enforce_block' },
      ],
      durationSeconds: 1500,
    })

    expect(first.policyHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(first.policyHash).toBe(second.policyHash)

    // Protected process (explorer.exe) is automatically forced to enabled: false
    const explorerRule = first.canonical.blockedApplications.find((a) => a.executable === 'explorer.exe')
    expect(explorerRule?.enabled).toBe(false)
  })

  it('enforces default-deny website evaluation: allows approved coding domains and blocks Instagram/unknown sites', () => {
    const { canonical } = computeCanonicalPolicySnapshot({
      userId: '00000000-0000-4000-8000-000000000101',
      sessionId: '00000000-0000-4000-8000-000000000902',
      defaultDeny: true,
      permittedDomains: ['github.com', 'leetcode.com', 'developer.mozilla.org'],
      blockedDomains: ['instagram.com', 'youtube.com'],
      blockedApplications: [],
      durationSeconds: 1500,
    })

    expect(evaluateWebsiteUrl('https://github.com/facebook/react', canonical)).toMatchObject({
      allowed: true,
      reason: 'explicit_permitted_domain',
      domain: 'github.com',
    })
    expect(evaluateWebsiteUrl('https://docs.github.com/en', canonical)).toMatchObject({
      allowed: true,
      reason: 'explicit_permitted_domain',
      domain: 'docs.github.com',
    })
    expect(evaluateWebsiteUrl('https://www.instagram.com/explore', canonical)).toMatchObject({
      allowed: false,
      reason: 'explicit_blocked_domain',
      domain: 'instagram.com',
    })
    expect(evaluateWebsiteUrl('https://news.ycombinator.com', canonical)).toMatchObject({
      allowed: false,
      reason: 'default_deny_unapproved_site',
      domain: 'news.ycombinator.com',
    })
  })

  it('locks focus session policy, rejects mid-session policy mutation with tamper evidence, records monitoring & block events, and restores cleanly', async () => {
    const sessionId = crypto.randomUUID()
    const userId = '00000000-0000-4000-8000-000000000101'

    // Ensure clean state first
    await handleEnforcerAction('COMPLETE_FOCUS_SESSION', { sessionId })

    // 1. Lock session
    const lockRes = await handleEnforcerAction('LOCK_FOCUS_SESSION', {
      userId,
      sessionId,
      policyVersion: 1,
      defaultDeny: true,
      permittedDomains: ['github.com', 'developer.mozilla.org'],
      blockedDomains: ['instagram.com'],
      blockedApplications: [
        { id: 'notepad', name: 'Notepad', executable: 'notepad.exe', enabled: true, mode: 'detect_only' },
      ],
      durationSeconds: 600,
      enforcementMode: 'strict_enforced',
    })
    expect(lockRes.status).toBe(200)
    expect(lockRes.payload.ok).toBe(true)
    expect(lockRes.payload.policyHash).toMatch(/^sha256:/)

    // 2. Attempt mid-session policy mutation -> rejected with 409 and logged to focus_tamper_events
    const mutateRes = await handleEnforcerAction('LOCK_FOCUS_SESSION', {
      userId,
      sessionId,
      policyVersion: 1,
      defaultDeny: false,
      permittedDomains: ['github.com', 'instagram.com'],
      blockedDomains: [],
      blockedApplications: [],
      durationSeconds: 600,
    })
    expect(mutateRes.status).toBe(409)
    expect(mutateRes.payload.code).toBe('POLICY_LOCKED_IMMUTABLE')
    expect(mutateRes.payload.tamperEvent.event_type).toBe('policy_mutation_attempt')

    // 3. Evaluate allowed vs blocked URL
    const githubEval = await handleEnforcerAction('EVALUATE_URL', {
      url: 'https://github.com/pulls',
      recordEvent: true,
    })
    expect(githubEval.payload.allowed).toBe(true)

    const instaEval = await handleEnforcerAction('EVALUATE_URL', {
      url: 'https://www.instagram.com/reels',
      recordEvent: true,
    })
    expect(instaEval.payload.allowed).toBe(false)
    expect(instaEval.payload.blockEvent.target_identifier).toBe('instagram.com')

    // 4. Record distinct camera monitoring events including interruption
    await handleEnforcerAction('RECORD_MONITORING_EVENT', {
      userId,
      sessionId,
      eventType: 'owner_verified',
      durationMs: 40000,
    })
    await handleEnforcerAction('RECORD_MONITORING_EVENT', {
      userId,
      sessionId,
      eventType: 'looking_away',
      durationMs: 5000,
    })
    await handleEnforcerAction('RECORD_MONITORING_EVENT', {
      userId,
      sessionId,
      eventType: 'monitoring_interrupted',
      durationMs: 15000,
      metadata: { reason: 'camera_stream_disconnected_test' },
    })

    // 5. Complete session and verify summary does NOT count interrupted time as focused time
    const completeRes = await handleEnforcerAction('COMPLETE_FOCUS_SESSION', {
      sessionId,
      status: 'completed',
    })
    expect(completeRes.status).toBe(200)
    expect(completeRes.payload.ok).toBe(true)
    const summary = completeRes.payload.summary
    expect(summary.verified_focused_seconds).toBe(40)
    expect(summary.looking_away_seconds).toBe(5)
    expect(summary.monitoring_interrupted_seconds).toBe(15)
    expect(summary.total_duration_seconds).toBe(60)
    expect(summary.website_block_count).toBeGreaterThanOrEqual(1)
    expect(summary.tamper_event_count).toBeGreaterThanOrEqual(2) // mutation attempt + camera interruption
  }, 15000)
})
