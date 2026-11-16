import { useEffect, useRef, useState } from 'react'
import clockAsset from '../assets/holographic-clock.jpg'

export interface HolographicClockProps {
  variant?: 'focus' | 'dashboard' | 'ambient'
  className?: string
  progress?: number // 0 to 1
  phase?: 'running' | 'paused' | 'idle'
  mode?: 'focus' | 'short_break' | 'long_break' | string
  interactive?: boolean
  motionEnabled?: boolean
}

export function HolographicClock({
  variant = 'dashboard',
  className = '',
  progress = 0,
  phase = 'idle',
  mode = 'focus',
  interactive = true,
  motionEnabled = true,
}: HolographicClockProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [parallax, setParallax] = useState({ x: 0, y: 0 })
  const [isReducedMotion, setIsReducedMotion] = useState(() => {
    if (typeof window === 'undefined') return false
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const isHtmlDisabled = typeof document !== 'undefined' && document.documentElement.dataset.holoMotion === 'disabled'
    return prefersReduced || isHtmlDisabled
  })
  const [isTabVisible, setIsTabVisible] = useState(() => (typeof document === 'undefined' ? true : !document.hidden))

  // Listen to prefers-reduced-motion, tab visibility, and motion preference
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    const handleMediaChange = (e: MediaQueryListEvent) => setIsReducedMotion(e.matches)
    mediaQuery.addEventListener('change', handleMediaChange)

    const handleVisibility = () => setIsTabVisible(!document.hidden)
    document.addEventListener('visibilitychange', handleVisibility)

    const checkMotionPref = () => {
      const isHtmlDisabled = document.documentElement.dataset.holoMotion === 'disabled'
      if (isHtmlDisabled) {
        setIsReducedMotion(true)
      } else {
        setIsReducedMotion(mediaQuery.matches)
      }
    }

    const observer = new MutationObserver(checkMotionPref)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-holo-motion'] })

    return () => {
      mediaQuery.removeEventListener('change', handleMediaChange)
      document.removeEventListener('visibilitychange', handleVisibility)
      observer.disconnect()
    }
  }, [])

  // Interactive mouse parallax tracking
  useEffect(() => {
    if (!interactive || isReducedMotion || !motionEnabled) return

    let rafId: number
    let targetX = 0
    let targetY = 0
    let currentX = 0
    let currentY = 0

    const handlePointerMove = (e: MouseEvent) => {
      const { innerWidth, innerHeight } = window
      targetX = ((e.clientX / innerWidth) - 0.5) * 2
      targetY = ((e.clientY / innerHeight) - 0.5) * 2
    }

    const animate = () => {
      currentX += (targetX - currentX) * 0.05
      currentY += (targetY - currentY) * 0.05
      setParallax({ x: currentX, y: currentY })
      rafId = requestAnimationFrame(animate)
    }

    window.addEventListener('mousemove', handlePointerMove, { passive: true })
    rafId = requestAnimationFrame(animate)

    return () => {
      window.removeEventListener('mousemove', handlePointerMove)
      cancelAnimationFrame(rafId)
    }
  }, [interactive, isReducedMotion, motionEnabled])

  const shouldAnimate = motionEnabled && !isReducedMotion && isTabVisible
  const isRunning = phase === 'running'
  const isPaused = phase === 'paused'
  const isBreak = mode === 'short_break' || mode === 'long_break'

  // Clock hand angles based on progress or continuous rotation
  const minuteAngle = progress * 360
  const hourAngle = (progress * 30) % 360

  const maxOffset = variant === 'focus' ? 3 : 8
  const offsetX = parallax.x * maxOffset
  const offsetY = parallax.y * maxOffset

  return (
    <div
      ref={containerRef}
      className={`holo-clock-root holo-clock--${variant} ${isRunning ? 'holo-clock--running' : ''} ${
        isPaused ? 'holo-clock--paused' : ''
      } ${isBreak ? 'holo-clock--break' : ''} ${className}`}
      aria-hidden="true"
      style={{
        transform: shouldAnimate
          ? `translate3d(${offsetX.toFixed(1)}px, ${offsetY.toFixed(1)}px, 0)`
          : undefined,
      }}
    >
      {/* 1. Underlying luminous image asset */}
      <div
        className="holo-clock-bg-image"
        style={{ backgroundImage: `url(${clockAsset})` }}
      />

      {/* 2. Concentric animated holographic SVG rings */}
      <svg
        className={`holo-clock-svg-rings ${shouldAnimate ? 'holo-animate' : ''}`}
        viewBox="0 0 400 400"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="holoCyanGlow" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#00f2fe" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#4facfe" stopOpacity="0.8" />
          </linearGradient>
          <linearGradient id="holoBreakGlow" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.8" />
          </linearGradient>
          <filter id="holoGlowFilter" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Outer Tech Ring (Counter-clockwise slow) */}
        <g className="holo-ring-outer">
          <circle
            cx="200"
            cy="200"
            r="186"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="18 12 6 12 36 12"
            opacity="0.65"
          />
          <circle
            cx="200"
            cy="200"
            r="192"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            strokeDasharray="4 24"
            opacity="0.45"
          />
        </g>

        {/* Middle Cyan Calibration Ring (Clockwise medium) */}
        <g className="holo-ring-middle">
          <circle
            cx="200"
            cy="200"
            r="158"
            fill="none"
            stroke="url(#holoCyanGlow)"
            strokeWidth="2"
            strokeDasharray="60 14 30 14 12 14"
            filter="url(#holoGlowFilter)"
            opacity="0.8"
          />
          {/* Tick markers */}
          {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => (
            <line
              key={deg}
              x1="200"
              y1="46"
              x2="200"
              y2={deg % 90 === 0 ? "36" : "41"}
              stroke="currentColor"
              strokeWidth={deg % 90 === 0 ? "2.5" : "1.2"}
              opacity={deg % 90 === 0 ? "0.9" : "0.5"}
              transform={`rotate(${deg} 200 200)`}
            />
          ))}
        </g>

        {/* Inner Cyber Reticle (Counter-clockwise fast) */}
        <g className="holo-ring-inner">
          <circle
            cx="200"
            cy="200"
            r="126"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeDasharray="12 8 4 8"
            opacity="0.55"
          />
          <circle
            cx="200"
            cy="200"
            r="120"
            fill="none"
            stroke="url(#holoCyanGlow)"
            strokeWidth="1"
            strokeDasharray="3 6"
            opacity="0.75"
          />
        </g>

        {/* Glowing Clock Hands (Focus Timer or Atmospheric Movement) */}
        <g className="holo-clock-hands" filter="url(#holoGlowFilter)">
          {/* Hour hand */}
          <line
            className="holo-hand-hour"
            x1="200"
            y1="200"
            x2="200"
            y2="135"
            stroke="url(#holoCyanGlow)"
            strokeWidth="3.5"
            strokeLinecap="round"
            transform={
              variant === 'focus'
                ? `rotate(${hourAngle} 200 200)`
                : undefined
            }
          />
          {/* Minute hand */}
          <line
            className="holo-hand-minute"
            x1="200"
            y1="200"
            x2="200"
            y2="105"
            stroke="#00f2fe"
            strokeWidth="2.5"
            strokeLinecap="round"
            transform={
              variant === 'focus'
                ? `rotate(${minuteAngle} 200 200)`
                : undefined
            }
          />
          {/* Laser-tip seconds needle */}
          <line
            className={`holo-hand-second ${isRunning ? 'holo-sweep-smooth' : ''}`}
            x1="200"
            y1="215"
            x2="200"
            y2="92"
            stroke="#ffffff"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          {/* Center glowing cyber hub */}
          <circle cx="200" cy="200" r="7" fill="#ffffff" filter="url(#holoGlowFilter)" />
          <circle cx="200" cy="200" r="3.5" fill="#00f2fe" />
        </g>

        {/* Ambient Cardinal Energy Brackets */}
        <path
          d="M 170 24 A 180 180 0 0 1 230 24"
          fill="none"
          stroke="url(#holoCyanGlow)"
          strokeWidth="3"
          strokeLinecap="round"
          filter="url(#holoGlowFilter)"
          opacity="0.85"
        />
        <path
          d="M 376 170 A 180 180 0 0 1 376 230"
          fill="none"
          stroke="url(#holoCyanGlow)"
          strokeWidth="3"
          strokeLinecap="round"
          filter="url(#holoGlowFilter)"
          opacity="0.85"
        />
        <path
          d="M 230 376 A 180 180 0 0 1 170 376"
          fill="none"
          stroke="url(#holoCyanGlow)"
          strokeWidth="3"
          strokeLinecap="round"
          filter="url(#holoGlowFilter)"
          opacity="0.85"
        />
        <path
          d="M 24 230 A 180 180 0 0 1 24 170"
          fill="none"
          stroke="url(#holoCyanGlow)"
          strokeWidth="3"
          strokeLinecap="round"
          filter="url(#holoGlowFilter)"
          opacity="0.85"
        />
      </svg>

      {/* 3. Volumetric cyan lighting & atmospheric flare */}
      <div className="holo-clock-flare" />
      <div className="holo-clock-scanlines" />
    </div>
  )
}
