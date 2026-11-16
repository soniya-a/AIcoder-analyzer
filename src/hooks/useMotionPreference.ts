import { useEffect, useState } from 'react'

const STORAGE_KEY = 'ai_coder_motion_enabled'

export function useMotionPreference() {
  const [motionEnabled, setMotionEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved !== null) return saved === 'true'
      if (typeof window !== 'undefined' && window.matchMedia) {
        return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      }
      return true
    } catch {
      return true
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(motionEnabled))
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.holoMotion = motionEnabled ? 'enabled' : 'disabled'
      }
    } catch {
      // Ignore localStorage errors
    }
  }, [motionEnabled])

  const toggleMotion = () => setMotionEnabled((prev) => !prev)

  return { motionEnabled, toggleMotion }
}

