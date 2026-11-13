export const CODING_MODE_RULE_ID = 1
export const DISTRACTION_BLOCKER_RULE_ID = 2
export const FOCUS_SESSION_RULE_ID = 3
export const MAX_PERMITTED_SITES = 80
export const MAX_DISTRACTION_SITES = 95
const MAX_DOMAIN_CONDITION_COUNT = 128

export const PROTECTED_DOMAINS = [
  '911.gov',
  '988lifeline.org',
  'poison.org',
  'ready.gov',
  '911.ca.gov',
]

const DOMAIN_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export function normalizeDomain(value) {
  if (typeof value !== 'string' || value.length > 300) {
    throw new Error('Invalid website domain.')
  }
  const trimmed = value.trim()
  if (!trimmed) throw new Error('Invalid website domain.')
  const authority = trimmed
    .replace(/^[a-z][a-z\d+.-]*:\/\//i, '')
    .split(/[/?#]/, 1)[0]
  if (authority.includes(':')) throw new Error('Website domains cannot include port numbers.')
  const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  if (!['http:', 'https:'].includes(url.protocol)
    || url.username
    || url.password
    || (url.pathname !== '/' && url.pathname !== '')
    || url.search
    || url.hash
    || (!['localhost', '127.0.0.1'].includes(url.hostname) && !DOMAIN_PATTERN.test(url.hostname))) {
    throw new Error('Invalid website domain.')
  }
  return url.hostname.toLowerCase()
}

export function buildBlockingRule(domains) {
  return buildDomainBlockRule(CODING_MODE_RULE_ID, [], domains, true)
}

export function buildDomainBlockRule(ruleId, domains, excludedDomains, blockAll = false) {
  const normalizedDomains = [...new Set(domains.map(normalizeDomain))]
  const normalizedExcludedDomains = [...new Set(excludedDomains.map(normalizeDomain))]
  if (normalizedDomains.length > MAX_DOMAIN_CONDITION_COUNT
    || normalizedExcludedDomains.length > MAX_DOMAIN_CONDITION_COUNT) {
    throw new Error('Too many permitted website domains.')
  }
  return {
    id: ruleId,
    priority: 1,
    action: { type: 'block' },
    condition: {
      ...(blockAll ? { urlFilter: '|http' } : { requestDomains: normalizedDomains }),
      resourceTypes: ['main_frame'],
      excludedRequestDomains: normalizedExcludedDomains,
    },
  }
}

export function domainMatches(hostname, domain) {
  return hostname === domain || hostname.endsWith(`.${domain}`)
}

export function buildCombinedPolicyRules(policy) {
  const codingDomains = [...new Set(policy.codingDomains.map(normalizeDomain))]
  const distractionDomains = [...new Set(policy.distractionDomains.map(normalizeDomain))]
  const protectedDomains = [...new Set([
    ...PROTECTED_DOMAINS,
    normalizeDomain(policy.dashboardDomain),
    normalizeDomain(policy.supabaseDomain),
  ])]
  const rules = []
  if (policy.codingEnabled) {
    rules.push(buildDomainBlockRule(
      CODING_MODE_RULE_ID,
      [],
      [...codingDomains, ...protectedDomains],
      true,
    ))
  }
  if (policy.distractionEnabled && policy.focusActive && distractionDomains.length > 0) {
    rules.push(buildDomainBlockRule(
      DISTRACTION_BLOCKER_RULE_ID,
      distractionDomains,
      [...(policy.codingEnabled || policy.focusActive ? codingDomains : []), ...protectedDomains],
    ))
  }
  if (policy.focusActive) {
    rules.push(buildDomainBlockRule(
      FOCUS_SESSION_RULE_ID,
      [],
      [...codingDomains, ...protectedDomains],
      true,
    ))
  }
  return rules
}
