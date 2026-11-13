import {
  DEFAULT_PERMITTED_SITES,
  validatePermittedSites,
  type CodingModeSettings,
  type PermittedWebsite,
} from './codingMode'
import {
  DEFAULT_DISTRACTION_CATEGORIES,
  validateCustomDistractionSites,
  validateDistractionCategories,
  type DistractionBlockerSettings,
  type DistractionCategory,
} from './distractionBlocker'
import { DEFAULT_BLOCKED_APPLICATIONS } from '../enforcer/windowsEnforcerClient'
import { supabase, type BlockedApplicationRule } from '../lib/supabase'

export interface StrictFocusUserPreferences {
  onboardingCompleted: boolean
  onboardingAgreedAt: string | null
  cameraConsentGranted: boolean
  codingMode: CodingModeSettings
  distractionBlocker: DistractionBlockerSettings
}

const PREFS_STORAGE_KEY_PREFIX = 'ai-coder-analyzer:strict-prefs:v1:'

export function createStrictDefaultDistractionCategories(): DistractionCategory[] {
  return DEFAULT_DISTRACTION_CATEGORIES.map((category) => ({
    ...category,
    sites: category.sites.map((site) => ({
      ...site,
      enabled: true,
    })),
  }))
}

export function createStrictDefaultDistractionSettings(): DistractionBlockerSettings {
  return {
    enabled: true,
    categories: createStrictDefaultDistractionCategories(),
    custom_sites: [],
    blocked_applications: DEFAULT_BLOCKED_APPLICATIONS.map((app) => ({ ...app })),
  }
}

export function createDefaultStrictFocusPreferences(): StrictFocusUserPreferences {
  return {
    onboardingCompleted: false,
    onboardingAgreedAt: null,
    cameraConsentGranted: false,
    codingMode: {
      enabled: false,
      permitted_sites: DEFAULT_PERMITTED_SITES.map((site) => ({ ...site })),
    },
    distractionBlocker: createStrictDefaultDistractionSettings(),
  }
}

export function isMissingSchemaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: unknown; message?: unknown; details?: unknown }
  const code = typeof candidate.code === 'string' ? candidate.code : ''
  const message = typeof candidate.message === 'string' ? candidate.message : ''
  if (['PGRST204', 'PGRST205', '42P01', '42703'].includes(code)) {
    return true
  }
  return message.includes('schema cache')
    || message.includes('Could not find the table')
    || message.includes('Could not find the')
    || (message.includes('relation') && message.includes('does not exist'))
    || (message.includes('column') && message.includes('does not exist'))
}

function prefsStorageKey(userId: string): string {
  return `${PREFS_STORAGE_KEY_PREFIX}${userId}`
}

export function readCachedStrictFocusPreferences(
  userId: string,
): StrictFocusUserPreferences | null {
  if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
    return null
  }
  try {
    const raw = localStorage.getItem(prefsStorageKey(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return parseStrictFocusPreferencesObject(parsed)
  } catch {
    return null
  }
}

export function writeCachedStrictFocusPreferences(
  userId: string,
  prefs: StrictFocusUserPreferences,
): void {
  if (typeof localStorage === 'undefined' || typeof localStorage.setItem !== 'function') {
    return
  }
  try {
    localStorage.setItem(prefsStorageKey(userId), JSON.stringify(prefs))
  } catch {
    // Ignore local storage errors
  }
}

export function parseStrictFocusPreferencesObject(
  raw: Record<string, unknown> | null | undefined,
): StrictFocusUserPreferences | null {
  if (!raw || typeof raw !== 'object') return null
  try {
    const codingRaw = raw.codingMode as Record<string, unknown> | undefined
    const distractionRaw = raw.distractionBlocker as Record<string, unknown> | undefined
    const permittedSites = codingRaw?.permitted_sites
      ? validatePermittedSites(codingRaw.permitted_sites)
      : DEFAULT_PERMITTED_SITES.map((site) => ({ ...site }))
    const categories = distractionRaw?.categories
      ? validateDistractionCategories(distractionRaw.categories)
      : createStrictDefaultDistractionCategories()
    const customSites = distractionRaw?.custom_sites
      ? validateCustomDistractionSites(distractionRaw.custom_sites)
      : []
    const blockedApplications = Array.isArray(distractionRaw?.blocked_applications)
      ? (distractionRaw.blocked_applications as BlockedApplicationRule[])
      : DEFAULT_BLOCKED_APPLICATIONS.map((app) => ({ ...app }))

    return {
      onboardingCompleted: raw.onboardingCompleted === true,
      onboardingAgreedAt: typeof raw.onboardingAgreedAt === 'string'
        ? raw.onboardingAgreedAt
        : null,
      cameraConsentGranted: raw.cameraConsentGranted === true,
      codingMode: {
        enabled: typeof codingRaw?.enabled === 'boolean' ? codingRaw.enabled : false,
        permitted_sites: permittedSites,
      },
      distractionBlocker: {
        enabled: typeof distractionRaw?.enabled === 'boolean' ? distractionRaw.enabled : true,
        categories,
        custom_sites: customSites,
        blocked_applications: blockedApplications,
      },
    }
  } catch {
    return null
  }
}

export async function loadStrictFocusPreferences(
  userId: string,
): Promise<StrictFocusUserPreferences> {
  const defaults = createDefaultStrictFocusPreferences()
  const cached = readCachedStrictFocusPreferences(userId)

  if (!supabase) {
    return cached ?? defaults
  }

  let metadataPrefs: StrictFocusUserPreferences | null = null
  try {
    const { data: sessionData } = await supabase.auth.getSession()
    const rawMeta = sessionData.session?.user?.id === userId
      ? (sessionData.session.user.user_metadata?.strict_focus_prefs as Record<string, unknown> | undefined)
      : undefined
    metadataPrefs = parseStrictFocusPreferencesObject(rawMeta)
  } catch {
    // Ignore session metadata read error
  }

  const fallback = cached ?? metadataPrefs ?? defaults

  const [userSettingsRes, codingRes, distractionRes] = await Promise.all([
    typeof supabase.from === 'function'
      ? supabase
          .from('user_settings')
          .select('onboarding_completed, onboarding_agreed_at, camera_consent_granted')
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    typeof supabase.from === 'function'
      ? supabase
          .from('coding_mode_settings')
          .select('enabled, permitted_sites')
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    typeof supabase.from === 'function'
      ? supabase
          .from('distraction_blocker_settings')
          .select('enabled, categories, custom_sites')
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])

  if (codingRes.error && !isMissingSchemaError(codingRes.error)) {
    throw codingRes.error
  }
  if (distractionRes.error && !isMissingSchemaError(distractionRes.error)) {
    throw distractionRes.error
  }

  const dbOnboardingCompleted = !userSettingsRes.error && userSettingsRes.data
    ? Boolean(userSettingsRes.data.onboarding_completed)
    : false
  const dbOnboardingAgreedAt = !userSettingsRes.error && userSettingsRes.data
    ? (userSettingsRes.data.onboarding_agreed_at ?? null)
    : null
  const dbCameraConsent = !userSettingsRes.error && userSettingsRes.data
    ? Boolean(userSettingsRes.data.camera_consent_granted)
    : false

  const hasSavedCodingRow = !codingRes.error && Boolean(codingRes.data)
  const hasSavedDistractionRow = !distractionRes.error && Boolean(distractionRes.data)

  const codingMode: CodingModeSettings = hasSavedCodingRow && codingRes.data
    ? {
        enabled: codingRes.data.enabled,
        permitted_sites: validatePermittedSites(codingRes.data.permitted_sites),
      }
    : fallback.codingMode

  const distractionBlocker: DistractionBlockerSettings = hasSavedDistractionRow && distractionRes.data
    ? {
        enabled: distractionRes.data.enabled,
        categories: distractionRes.data.categories && Array.isArray(distractionRes.data.categories) && distractionRes.data.categories.length > 0
          ? validateDistractionCategories(distractionRes.data.categories)
          : fallback.distractionBlocker.categories,
        custom_sites: validateCustomDistractionSites(distractionRes.data.custom_sites),
        blocked_applications: fallback.distractionBlocker.blocked_applications
          ?? DEFAULT_BLOCKED_APPLICATIONS.map((app) => ({ ...app })),
      }
    : fallback.distractionBlocker

  const onboardingCompleted = dbOnboardingCompleted
    || fallback.onboardingCompleted
    || hasSavedCodingRow
    || hasSavedDistractionRow

  const resolved: StrictFocusUserPreferences = {
    onboardingCompleted,
    onboardingAgreedAt: dbOnboardingAgreedAt ?? fallback.onboardingAgreedAt,
    cameraConsentGranted: dbCameraConsent || fallback.cameraConsentGranted,
    codingMode,
    distractionBlocker,
  }

  writeCachedStrictFocusPreferences(userId, resolved)
  return resolved
}

export async function saveStrictFocusOnboardingAndPreferences(
  userId: string,
  params: {
    cameraConsentGranted: boolean
    permittedSites: PermittedWebsite[]
    distractionSettings?: DistractionBlockerSettings
    codingEnabled?: boolean
  },
): Promise<StrictFocusUserPreferences> {
  const validatedPermittedSites = validatePermittedSites(params.permittedSites)
  const distractionBlocker: DistractionBlockerSettings = params.distractionSettings
    ? {
        enabled: params.distractionSettings.enabled,
        categories: validateDistractionCategories(params.distractionSettings.categories),
        custom_sites: validateCustomDistractionSites(params.distractionSettings.custom_sites),
        blocked_applications: params.distractionSettings.blocked_applications
          ?? DEFAULT_BLOCKED_APPLICATIONS.map((app) => ({ ...app })),
      }
    : createStrictDefaultDistractionSettings()

  const agreedAt = new Date().toISOString()
  const nextPrefs: StrictFocusUserPreferences = {
    onboardingCompleted: true,
    onboardingAgreedAt: agreedAt,
    cameraConsentGranted: params.cameraConsentGranted,
    codingMode: {
      enabled: params.codingEnabled ?? false,
      permitted_sites: validatedPermittedSites,
    },
    distractionBlocker,
  }

  writeCachedStrictFocusPreferences(userId, nextPrefs)

  if (supabase) {
    const [userSettingsWrite, codingWrite, distractionWrite] = await Promise.all([
      supabase
        .from('user_settings')
        .upsert({
          user_id: userId,
          onboarding_completed: true,
          onboarding_agreed_at: agreedAt,
          camera_consent_granted: params.cameraConsentGranted,
        }, { onConflict: 'user_id' }),
      supabase
        .from('coding_mode_settings')
        .upsert({
          user_id: userId,
          enabled: nextPrefs.codingMode.enabled,
          permitted_sites: nextPrefs.codingMode.permitted_sites,
        }, { onConflict: 'user_id' }),
      supabase
        .from('distraction_blocker_settings')
        .upsert({
          user_id: userId,
          enabled: nextPrefs.distractionBlocker.enabled,
          categories: nextPrefs.distractionBlocker.categories,
          custom_sites: nextPrefs.distractionBlocker.custom_sites,
        }, { onConflict: 'user_id' }),
    ])

    if (userSettingsWrite.error && !isMissingSchemaError(userSettingsWrite.error)) {
      throw userSettingsWrite.error
    }
    if (codingWrite.error && !isMissingSchemaError(codingWrite.error)) {
      throw codingWrite.error
    }
    if (distractionWrite.error && !isMissingSchemaError(distractionWrite.error)) {
      throw distractionWrite.error
    }

    if (typeof supabase.auth?.updateUser === 'function') {
      await supabase.auth.updateUser({
        data: { strict_focus_prefs: nextPrefs },
      }).catch(() => undefined)
    }
  }

  return nextPrefs
}

