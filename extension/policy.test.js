import { describe, expect, it } from 'vitest'
import {
  buildCombinedPolicyRules,
  buildBlockingRule,
  CODING_MODE_RULE_ID,
  DISTRACTION_BLOCKER_RULE_ID,
  FOCUS_SESSION_RULE_ID,
  domainMatches,
  normalizeDomain,
  PROTECTED_DOMAINS,
} from './policy.js'

describe('Chrome Coding Mode policy', () => {
  it('normalizes and deduplicates permitted domains in a top-level navigation rule', () => {
    const rule = buildBlockingRule(['GitHub.com', 'https://github.com/', 'docs.python.org'])
    expect(rule.action.type).toBe('block')
    expect(rule.condition.resourceTypes).toEqual(['main_frame'])
    expect(rule.condition.excludedRequestDomains).toEqual(['github.com', 'docs.python.org'])
    expect(rule.condition.excludedDomains).toBeUndefined()
  })

  it('rejects URL paths and non-web protocols', () => {
    expect(() => normalizeDomain('https://example.com/private')).toThrow()
    expect(() => normalizeDomain('https://example.com:443')).toThrow()
    expect(() => normalizeDomain('javascript:alert(1)')).toThrow()
  })

  it('accepts the local dashboard loopback host', () => {
    expect(normalizeDomain('127.0.0.1')).toBe('127.0.0.1')
  })

  it('keeps emergency information sites in the protected bypass list', () => {
    expect(PROTECTED_DOMAINS).toContain('911.gov')
    expect(PROTECTED_DOMAINS).toContain('988lifeline.org')
  })

  it('keeps Coding Mode and Distraction Blocker independent with allowlist precedence', () => {
    const activeRules = buildCombinedPolicyRules({
      codingEnabled: true,
      codingDomains: ['github.com', 'youtube.com'],
      distractionEnabled: true,
      distractionDomains: ['youtube.com', 'instagram.com'],
      focusActive: true,
      dashboardDomain: 'localhost',
      supabaseDomain: 'project.supabase.co',
    })
    expect(activeRules.map((rule) => rule.id)).toEqual([
      CODING_MODE_RULE_ID,
      DISTRACTION_BLOCKER_RULE_ID,
      FOCUS_SESSION_RULE_ID,
    ])
    expect(activeRules[0].condition.excludedRequestDomains).toContain('youtube.com')
    expect(activeRules[1].condition.requestDomains).toEqual(['youtube.com', 'instagram.com'])
    expect(activeRules[1].condition.excludedRequestDomains).toContain('youtube.com')
    expect(activeRules[1].condition.excludedRequestDomains).toContain('localhost')
    expect(activeRules[1].condition.excludedRequestDomains).toContain('github.com')
    expect(activeRules[2].condition.excludedRequestDomains).toContain('project.supabase.co')

    const focusEnded = buildCombinedPolicyRules({
      codingEnabled: true,
      codingDomains: ['github.com'],
      distractionEnabled: true,
      distractionDomains: ['instagram.com'],
      focusActive: false,
      dashboardDomain: 'localhost',
      supabaseDomain: 'project.supabase.co',
    })
    expect(focusEnded.map((rule) => rule.id)).toEqual([CODING_MODE_RULE_ID])
  })

  it('creates default-deny focus rules while allowing configured coding and educational sites', () => {
    const rules = buildCombinedPolicyRules({
      codingEnabled: false,
      codingDomains: ['github.com', 'developer.mozilla.org', 'docs.python.org', 'stackoverflow.com'],
      distractionEnabled: false,
      distractionDomains: [],
      focusActive: true,
      dashboardDomain: 'localhost',
      supabaseDomain: 'project.supabase.co',
    })
    const focusRule = rules.find((rule) => rule.id === FOCUS_SESSION_RULE_ID)

    expect(focusRule).toBeDefined()
    expect(focusRule.condition).toMatchObject({
      urlFilter: '|http',
      resourceTypes: ['main_frame'],
    })
    expect(focusRule.condition.excludedRequestDomains).toEqual(expect.arrayContaining([
      'github.com',
      'developer.mozilla.org',
      'docs.python.org',
      'stackoverflow.com',
      'localhost',
      'project.supabase.co',
    ]))

    for (const blockedDomain of [
      'instagram.com',
      'www.instagram.com',
      'netflix.com',
      'www.netflix.com',
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'unknown.example',
    ]) {
      expect(focusRule.condition.excludedRequestDomains.some((domain) => (
        domainMatches(blockedDomain, domain)
      ))).toBe(false)
    }
    for (const allowedDomain of [
      'github.com',
      'docs.github.com',
      'gist.github.com',
      'developer.mozilla.org',
      'docs.python.org',
      'stackoverflow.com',
      'project.supabase.co',
      'localhost',
    ]) {
      expect(focusRule.condition.excludedRequestDomains.some((domain) => (
        domainMatches(allowedDomain, domain)
      ))).toBe(true)
    }
  })

  it('gives the configured allowlist precedence over a conflicting distraction blocklist', () => {
    const rules = buildCombinedPolicyRules({
      codingEnabled: false,
      codingDomains: ['youtube.com'],
      distractionEnabled: true,
      distractionDomains: ['youtube.com', 'instagram.com'],
      focusActive: true,
      dashboardDomain: 'localhost',
      supabaseDomain: 'project.supabase.co',
    })
    const distractionRule = rules.find((rule) => rule.id === DISTRACTION_BLOCKER_RULE_ID)
    const focusRule = rules.find((rule) => rule.id === FOCUS_SESSION_RULE_ID)

    expect(distractionRule.condition.requestDomains).toEqual(['youtube.com', 'instagram.com'])
    expect(distractionRule.condition.excludedRequestDomains).toContain('youtube.com')
    expect(focusRule.condition.excludedRequestDomains).toContain('youtube.com')
    expect(focusRule.condition.excludedRequestDomains).not.toContain('instagram.com')
  })

  it('removes focus and distraction rules when focus ends even if Distraction Blocker remains enabled', () => {
    const rules = buildCombinedPolicyRules({
      codingEnabled: false,
      codingDomains: ['github.com'],
      distractionEnabled: true,
      distractionDomains: ['instagram.com', 'netflix.com'],
      focusActive: false,
      dashboardDomain: 'localhost',
      supabaseDomain: 'project.supabase.co',
    })
    expect(rules).toEqual([])
  })
})
