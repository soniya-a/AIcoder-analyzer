import { normalizeWebsiteDomain, type PermittedWebsite } from './codingMode'
import type { BlockedApplicationRule } from '../lib/supabase'

export interface DistractionCategory {
  id: string
  label: string
  sites: PermittedWebsite[]
}

export interface DistractionBlockerSettings {
  enabled: boolean
  categories: DistractionCategory[]
  custom_sites: PermittedWebsite[]
  blocked_applications?: BlockedApplicationRule[]
}

export const MAX_DISTRACTION_SITES = 120

export const DEFAULT_DISTRACTION_CATEGORIES: DistractionCategory[] = [
  {
    id: 'social-media',
    label: 'Social Media',
    sites: [
      { id: 'facebook', domain: 'facebook.com', enabled: false },
      { id: 'instagram', domain: 'instagram.com', enabled: false },
      { id: 'reddit', domain: 'reddit.com', enabled: false },
      { id: 'tiktok', domain: 'tiktok.com', enabled: false },
      { id: 'x', domain: 'x.com', enabled: false },
      { id: 'threads', domain: 'threads.net', enabled: false },
      { id: 'snapchat', domain: 'snapchat.com', enabled: false },
      { id: 'pinterest', domain: 'pinterest.com', enabled: false },
      { id: 'discord', domain: 'discord.com', enabled: false },
    ],
  },
  {
    id: 'video-entertainment',
    label: 'Video and Entertainment',
    sites: [
      { id: 'youtube', domain: 'youtube.com', enabled: false },
      { id: 'twitch', domain: 'twitch.tv', enabled: false },
      { id: 'netflix', domain: 'netflix.com', enabled: false },
      { id: 'disneyplus', domain: 'disneyplus.com', enabled: false },
      { id: 'primevideo', domain: 'primevideo.com', enabled: false },
      { id: 'spotify', domain: 'spotify.com', enabled: false },
    ],
  },
  {
    id: 'gaming',
    label: 'Gaming',
    sites: [
      { id: 'roblox', domain: 'roblox.com', enabled: false },
      { id: 'steampowered', domain: 'steampowered.com', enabled: false },
      { id: 'epicgames', domain: 'epicgames.com', enabled: false },
      { id: 'steamcommunity', domain: 'steamcommunity.com', enabled: false },
      { id: 'steamstore', domain: 'store.steampowered.com', enabled: false },
    ],
  },
  {
    id: 'shopping',
    label: 'Shopping',
    sites: [
      { id: 'amazon', domain: 'amazon.com', enabled: false },
      { id: 'amazon-in', domain: 'amazon.in', enabled: false },
      { id: 'flipkart', domain: 'flipkart.com', enabled: false },
      { id: 'ebay', domain: 'ebay.com', enabled: false },
      { id: 'etsy', domain: 'etsy.com', enabled: false },
    ],
  },
]

export const DEFAULT_DISTRACTION_SETTINGS: DistractionBlockerSettings = {
  enabled: false,
  categories: DEFAULT_DISTRACTION_CATEGORIES,
  custom_sites: [],
}

function validateSite(site: unknown): PermittedWebsite {
  if (!site || typeof site !== 'object') throw new Error('A distraction website entry is invalid.')
  const entry = site as Record<string, unknown>
  if (typeof entry.id !== 'string'
    || !/^[a-zA-Z0-9_-]{1,80}$/.test(entry.id)
    || typeof entry.domain !== 'string'
    || typeof entry.enabled !== 'boolean') {
    throw new Error('A distraction website entry is invalid.')
  }
  return {
    id: entry.id,
    domain: normalizeWebsiteDomain(entry.domain),
    enabled: entry.enabled,
  }
}

export function validateDistractionCategories(value: unknown): DistractionCategory[] {
  if (!Array.isArray(value) || value.length > DEFAULT_DISTRACTION_CATEGORIES.length) {
    throw new Error('The saved distraction categories are invalid.')
  }
  const templateById = new Map(DEFAULT_DISTRACTION_CATEGORIES.map((category) => [category.id, category]))
  const seenCategories = new Set<string>()
  const seenIds = new Set<string>()
  const seenDomains = new Set<string>()

  const categories = value.map((category: unknown) => {
    if (!category || typeof category !== 'object') {
      throw new Error('A saved distraction category is invalid.')
    }
    const entry = category as Record<string, unknown>
    const template = typeof entry.id === 'string' ? templateById.get(entry.id) : undefined
    if (!template || entry.label !== template.label || !Array.isArray(entry.sites)) {
      throw new Error('A saved distraction category is invalid.')
    }
    if (seenCategories.has(template.id)) throw new Error('Duplicate distraction categories are not allowed.')
    seenCategories.add(template.id)
    const configuredSites = new Map(
      entry.sites.map((site: unknown) => {
        const validSite = validateSite(site)
        return [validSite.id, validSite] as const
      }),
    )
    if (configuredSites.size !== template.sites.length
      || template.sites.some((site) => !configuredSites.has(site.id))) {
      throw new Error('A saved distraction category has unexpected website entries.')
    }
    return {
      id: template.id,
      label: template.label,
      sites: template.sites.map((templateSite) => {
        const configured = configuredSites.get(templateSite.id)
        if (!configured || configured.domain !== templateSite.domain) {
          throw new Error('Default category websites cannot be changed.')
        }
        if (seenIds.has(configured.id) || seenDomains.has(configured.domain)) {
          throw new Error('Distraction website entries must be unique.')
        }
        seenIds.add(configured.id)
        seenDomains.add(configured.domain)
        return configured
      }),
    }
  })

  return DEFAULT_DISTRACTION_CATEGORIES.map((template) => (
    categories.find((category) => category.id === template.id) ?? template
  ))
}

export function validateCustomDistractionSites(value: unknown): PermittedWebsite[] {
  if (!Array.isArray(value) || value.length > MAX_DISTRACTION_SITES) {
    throw new Error(`The custom distraction list must contain at most ${MAX_DISTRACTION_SITES} websites.`)
  }
  const sites = value.map(validateSite)
  const ids = sites.map(({ id }) => id)
  const domains = sites.map(({ domain }) => domain)
  if (new Set(ids).size !== ids.length || new Set(domains).size !== domains.length) {
    throw new Error('Custom distraction websites must be unique.')
  }
  const suggestedDomains = new Set(DEFAULT_DISTRACTION_CATEGORIES.flatMap(
    (category) => category.sites.map((site) => site.domain),
  ))
  const suggestedIds = new Set(DEFAULT_DISTRACTION_CATEGORIES.flatMap(
    (category) => category.sites.map((site) => site.id),
  ))
  if (domains.some((domain) => suggestedDomains.has(domain))) {
    throw new Error('Use the suggested website checkbox instead of adding it as a custom domain.')
  }
  if (ids.some((id) => suggestedIds.has(id))) {
    throw new Error('Custom website IDs cannot reuse a suggested website ID.')
  }
  return sites
}

export function getEnabledDistractionSites(
  categories: DistractionCategory[],
  customSites: PermittedWebsite[],
): PermittedWebsite[] {
  return [
    ...categories.flatMap((category) => category.sites.filter((site) => site.enabled)),
    ...customSites.filter((site) => site.enabled),
  ]
}

export function findPolicyConflicts(
  permittedSites: PermittedWebsite[],
  distractionSites: PermittedWebsite[],
): string[] {
  const permitted = permittedSites.filter((site) => site.enabled).map((site) => site.domain)
  return [...new Set(distractionSites
    .filter((site) => site.enabled && permitted.some((domain) => (
      site.domain === domain || site.domain.endsWith(`.${domain}`) || domain.endsWith(`.${site.domain}`)
    )))
    .map((site) => site.domain))]
}
