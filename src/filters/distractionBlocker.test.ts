import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DISTRACTION_CATEGORIES,
  findPolicyConflicts,
  getEnabledDistractionSites,
  validateCustomDistractionSites,
  validateDistractionCategories,
} from './distractionBlocker'

describe('Distraction Blocker configuration', () => {
  it('provides the four suggested website categories with opt-in sites', () => {
    expect(DEFAULT_DISTRACTION_CATEGORIES.map(({ label }) => label)).toEqual([
      'Social Media',
      'Video and Entertainment',
      'Gaming',
      'Shopping',
    ])
    expect(DEFAULT_DISTRACTION_CATEGORIES.flatMap(({ sites }) => sites)
      .every(({ enabled }) => !enabled)).toBe(true)
  })

  it('validates categories and extracts only selected sites', () => {
    const categories = DEFAULT_DISTRACTION_CATEGORIES.map((category) => ({
      ...category,
      sites: category.sites.map((site) => ({
        ...site,
        enabled: site.id === 'instagram' || site.id === 'youtube',
      })),
    }))
    const normalized = validateDistractionCategories(categories)
    expect(getEnabledDistractionSites(normalized, [])).toEqual([
      { id: 'instagram', domain: 'instagram.com', enabled: true },
      { id: 'youtube', domain: 'youtube.com', enabled: true },
    ])
  })

  it('rejects unknown categories and invalid custom entries', () => {
    expect(() => validateDistractionCategories([{ id: 'made-up', label: 'Other', sites: [] }]))
      .toThrow('A saved distraction category is invalid.')
    expect(() => validateCustomDistractionSites([
      { id: 'custom-site', domain: 'instagram.com', enabled: true },
    ])).toThrow('Use the suggested website checkbox')
    expect(() => validateCustomDistractionSites([
      { id: 'bad id', domain: 'example.com', enabled: true },
    ])).toThrow('A distraction website entry is invalid.')
  })

  it('finds exact and subdomain conflicts and gives Coding Mode the allow precedence', () => {
    expect(findPolicyConflicts(
      [{ id: 'docs', domain: 'docs.example.com', enabled: true }],
      [
        { id: 'same', domain: 'docs.example.com', enabled: true },
        { id: 'child', domain: 'www.docs.example.com', enabled: true },
        { id: 'other', domain: 'example.net', enabled: true },
      ],
    )).toEqual(['docs.example.com', 'www.docs.example.com'])
  })
})
