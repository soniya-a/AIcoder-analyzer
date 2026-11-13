import { CENTRAL_APPROVED_DOMAINS } from './centralPolicy'

export interface PermittedWebsite {
  id: string
  domain: string
  enabled: boolean
}

export interface CodingModeSettings {
  enabled: boolean
  permitted_sites: PermittedWebsite[]
}

export const DEFAULT_PERMITTED_SITES: PermittedWebsite[] = CENTRAL_APPROVED_DOMAINS.map((domain) => ({
  id: domain.replace(/[^a-z0-9_-]/g, '-'),
  domain,
  enabled: true,
}))

export const MAX_PERMITTED_SITES = 80

const DOMAIN_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export function normalizeWebsiteDomain(value: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 320) {
    throw new Error('Enter a website domain, such as github.com.')
  }
  const authority = trimmed
    .replace(/^[a-z][a-z\d+.-]*:\/\//i, '')
    .split(/[/?#]/, 1)[0]
  if (authority.includes(':')) {
    throw new Error('Enter a website domain without a port number.')
  }

  let url: URL
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  } catch {
    throw new Error('Enter a valid website domain, without a path or search query.')
  }

  if (!['http:', 'https:'].includes(url.protocol)
    || url.username
    || url.password
    || (url.pathname !== '/' && url.pathname !== '')
    || url.search
    || url.hash
    || (!['localhost', '127.0.0.1'].includes(url.hostname) && !DOMAIN_PATTERN.test(url.hostname))) {
    throw new Error('Enter a valid website domain, without a path or search query.')
  }

  return url.hostname.toLowerCase()
}

export function validatePermittedSites(sites: unknown): PermittedWebsite[] {
  if (!Array.isArray(sites)) throw new Error('The saved website list is invalid.')
  if (sites.length > MAX_PERMITTED_SITES) {
    throw new Error(`You can configure up to ${MAX_PERMITTED_SITES} websites.`)
  }

  const normalized = sites.map((site: unknown) => {
    if (!site || typeof site !== 'object') throw new Error('A saved website entry is invalid.')
    const entry = site as Record<string, unknown>
    if (typeof entry.id !== 'string'
      || !/^[a-zA-Z0-9_-]{1,80}$/.test(entry.id)
      || typeof entry.domain !== 'string'
      || typeof entry.enabled !== 'boolean') {
      throw new Error('A saved website entry is invalid.')
    }
    return {
      id: entry.id,
      domain: normalizeWebsiteDomain(entry.domain),
      enabled: entry.enabled,
    }
  })
  const domains = normalized.map(({ domain }) => domain)
  if (new Set(domains).size !== domains.length) {
    throw new Error('Each website can only be listed once.')
  }
  const ids = normalized.map(({ id }) => id)
  if (new Set(ids).size !== ids.length) {
    throw new Error('Each website entry must have a unique ID.')
  }
  return normalized
}
