export interface LocalMonitoringStats {
  focusedSeconds: number
  distractedSeconds: number
  faceMissingSeconds: number
}

export const LOCAL_MONITORING_STATS_KEY_PREFIX = 'ai-coder-analyzer:monitoring-stats:'

const EMPTY_STATS: LocalMonitoringStats = {
  focusedSeconds: 0,
  distractedSeconds: 0,
  faceMissingSeconds: 0,
}

function isValidStats(value: unknown): value is LocalMonitoringStats {
  if (!value || typeof value !== 'object') return false
  const stats = value as Record<string, unknown>
  return ['focusedSeconds', 'distractedSeconds', 'faceMissingSeconds'].every((key) => (
    Number.isSafeInteger(stats[key]) && Number(stats[key]) >= 0
  ))
}

export function readLocalMonitoringStats(userId: string): LocalMonitoringStats {
  const raw = localStorage.getItem(`${LOCAL_MONITORING_STATS_KEY_PREFIX}${userId}`)
  if (!raw) return { ...EMPTY_STATS }
  const parsed: unknown = JSON.parse(raw)
  if (!isValidStats(parsed)) throw new Error('Saved local monitoring statistics are invalid.')
  return parsed
}

export function addLocalMonitoringSeconds(
  userId: string,
  status: 'focused' | 'distracted' | 'not_detected' | 'checking',
  seconds: number,
): void {
  if (!Number.isSafeInteger(seconds) || seconds < 1 || status === 'checking') return
  const stats = readLocalMonitoringStats(userId)
  if (status === 'focused') stats.focusedSeconds += seconds
  else if (status === 'distracted') stats.distractedSeconds += seconds
  else stats.faceMissingSeconds += seconds
  localStorage.setItem(`${LOCAL_MONITORING_STATS_KEY_PREFIX}${userId}`, JSON.stringify(stats))
}
