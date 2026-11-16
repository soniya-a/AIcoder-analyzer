import { useEffect, useRef } from 'react'
import worldMapAsset from '../assets/digital-world-map.jpg'

interface NetworkNode {
  x: number // 0 to 1 relative to map width
  y: number // 0 to 1 relative to map height
  radius: number
  baseAlpha: number
  pulseSpeed: number
  pulseOffset: number
  color: string // 'cyan' | 'blue' | 'amber'
  name: string
}

interface Connection {
  from: number
  to: number
  curvature: number
}

interface Pulse {
  connectionIndex: number
  progress: number
  speed: number
  size: number
  color: string
  reverse: boolean
}

interface FloatingParticle {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  alpha: number
  pulseSpeed: number
  pulseOffset: number
  color: 'cyan' | 'purple' | 'blue'
}

// 16 strategic geographical hub coordinates aligned with the visual map
const NETWORK_NODES: NetworkNode[] = [
  // North America
  { x: 0.16, y: 0.38, radius: 3.5, baseAlpha: 0.85, pulseSpeed: 1.8, pulseOffset: 0.2, color: 'cyan', name: 'US-West' },
  { x: 0.26, y: 0.36, radius: 4.0, baseAlpha: 0.95, pulseSpeed: 2.1, pulseOffset: 1.1, color: 'cyan', name: 'US-East' },
  { x: 0.22, y: 0.49, radius: 2.5, baseAlpha: 0.70, pulseSpeed: 1.5, pulseOffset: 2.4, color: 'amber', name: 'Central-Am' },
  // South America
  { x: 0.30, y: 0.70, radius: 3.5, baseAlpha: 0.85, pulseSpeed: 1.9, pulseOffset: 3.3, color: 'cyan', name: 'Brazil' },
  { x: 0.26, y: 0.78, radius: 2.5, baseAlpha: 0.70, pulseSpeed: 1.4, pulseOffset: 0.7, color: 'blue', name: 'Argentina' },
  // Europe
  { x: 0.47, y: 0.34, radius: 4.0, baseAlpha: 0.95, pulseSpeed: 2.3, pulseOffset: 1.8, color: 'cyan', name: 'UK-London' },
  { x: 0.54, y: 0.31, radius: 3.5, baseAlpha: 0.90, pulseSpeed: 1.7, pulseOffset: 4.1, color: 'cyan', name: 'Frankfurt' },
  // Africa
  { x: 0.48, y: 0.50, radius: 2.5, baseAlpha: 0.75, pulseSpeed: 1.6, pulseOffset: 2.9, color: 'amber', name: 'N-Africa' },
  { x: 0.55, y: 0.76, radius: 3.0, baseAlpha: 0.80, pulseSpeed: 1.5, pulseOffset: 0.5, color: 'cyan', name: 'S-Africa' },
  // Middle East & India
  { x: 0.63, y: 0.44, radius: 3.5, baseAlpha: 0.90, pulseSpeed: 2.0, pulseOffset: 3.7, color: 'cyan', name: 'Middle-East' },
  { x: 0.71, y: 0.52, radius: 4.5, baseAlpha: 1.00, pulseSpeed: 2.4, pulseOffset: 1.3, color: 'cyan', name: 'India' },
  // East & SE Asia
  { x: 0.82, y: 0.37, radius: 4.0, baseAlpha: 0.95, pulseSpeed: 2.2, pulseOffset: 2.6, color: 'cyan', name: 'Tokyo' },
  { x: 0.78, y: 0.44, radius: 3.5, baseAlpha: 0.85, pulseSpeed: 1.8, pulseOffset: 4.5, color: 'amber', name: 'E-Asia' },
  { x: 0.78, y: 0.64, radius: 3.5, baseAlpha: 0.90, pulseSpeed: 2.0, pulseOffset: 0.9, color: 'cyan', name: 'Singapore' },
  // Oceania
  { x: 0.88, y: 0.78, radius: 3.5, baseAlpha: 0.85, pulseSpeed: 1.7, pulseOffset: 3.1, color: 'amber', name: 'Sydney' },
  { x: 0.83, y: 0.74, radius: 2.5, baseAlpha: 0.70, pulseSpeed: 1.4, pulseOffset: 1.6, color: 'blue', name: 'Australia-W' },
]

// Network connections connecting the hubs across oceans and continents
const CONNECTIONS: Connection[] = [
  // Transatlantic & Pan-American
  { from: 0, to: 1, curvature: 0.08 }, // US West to US East
  { from: 1, to: 5, curvature: -0.15 }, // US East to London
  { from: 0, to: 2, curvature: 0.05 }, // US West to Central Am
  { from: 1, to: 3, curvature: 0.08 }, // US East to Brazil
  { from: 2, to: 3, curvature: -0.06 }, // Central Am to Brazil
  { from: 3, to: 4, curvature: 0.04 }, // Brazil to Argentina
  // Europe & Africa
  { from: 5, to: 6, curvature: 0.04 }, // London to Frankfurt
  { from: 5, to: 7, curvature: -0.06 }, // London to N-Africa
  { from: 6, to: 9, curvature: -0.08 }, // Frankfurt to Middle-East
  { from: 7, to: 8, curvature: 0.05 }, // N-Africa to S-Africa
  { from: 3, to: 8, curvature: -0.12 }, // Brazil to S-Africa (Trans-South-Atlantic)
  // Asia-Pacific & Indian Ocean
  { from: 9, to: 10, curvature: -0.05 }, // Middle-East to India
  { from: 10, to: 13, curvature: 0.08 }, // India to Singapore
  { from: 10, to: 12, curvature: -0.07 }, // India to E-Asia
  { from: 12, to: 11, curvature: 0.06 }, // E-Asia to Tokyo
  { from: 13, to: 14, curvature: -0.05 }, // Singapore to Sydney
  { from: 14, to: 15, curvature: 0.03 }, // Sydney to Australia-W
  { from: 11, to: 0, curvature: -0.22 }, // Tokyo to US West (Trans-Pacific route)
]

const COLOR_MAP = {
  cyan: {
    core: '#ffffff',
    glow: '#00f2fe',
    pulse: '#38bdf8',
    halo: 'rgba(0, 242, 254, 0.45)',
  },
  blue: {
    core: '#e0f2fe',
    glow: '#3b82f6',
    pulse: '#60a5fa',
    halo: 'rgba(59, 130, 246, 0.35)',
  },
  purple: {
    core: '#faf5ff',
    glow: '#a855f7',
    pulse: '#c084fc',
    halo: 'rgba(168, 85, 247, 0.40)',
  },
  amber: {
    core: '#fffbeb',
    glow: '#fbbf24',
    pulse: '#f59e0b',
    halo: 'rgba(251, 191, 36, 0.40)',
  },
}

export function DigitalWorldMap() {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapImageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const container = containerRef.current
    const mapImage = mapImageRef.current
    const canvas = canvasRef.current
    if (!container || !canvas || !mapImage) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let animationFrameId: number
    let isVisible = true
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // Mouse coordinates tracking with smooth lerp
    let mouseTargetX = 0
    let mouseTargetY = 0
    let mouseCurrentX = 0
    let mouseCurrentY = 0
    let isMouseOver = false
    let canvasPointerX = -1000
    let canvasPointerY = -1000

    // Canvas size tracking
    let width = container.clientWidth
    let height = container.clientHeight

    function resizeCanvas() {
      if (!canvas || !container) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = container.clientWidth
      height = container.clientHeight
      canvas.width = width * dpr
      canvas.height = height * dpr
      ctx?.scale(dpr, dpr)
    }

    resizeCanvas()
    window.addEventListener('resize', resizeCanvas)

    // Mouse move on parent auth-aside
    const parentAside = container.closest('.auth-aside') as HTMLElement | null
    const handlePointerMove = (e: PointerEvent) => {
      if (!parentAside) return
      const rect = parentAside.getBoundingClientRect()
      const px = e.clientX - rect.left
      const py = e.clientY - rect.top

      // Normalized coordinates (-1 to 1) for parallax
      mouseTargetX = ((px / rect.width) - 0.5) * 2
      mouseTargetY = ((py / rect.height) - 0.5) * 2
      canvasPointerX = px
      canvasPointerY = py
      isMouseOver = true
    }

    const handlePointerLeave = () => {
      mouseTargetX = 0
      mouseTargetY = 0
      isMouseOver = false
      canvasPointerX = -1000
      canvasPointerY = -1000
    }

    if (parentAside) {
      parentAside.addEventListener('pointermove', handlePointerMove, { passive: true })
      parentAside.addEventListener('pointerleave', handlePointerLeave, { passive: true })
    }

    // Initialize network pulses
    const pulses: Pulse[] = CONNECTIONS.map((_, idx) => ({
      connectionIndex: idx,
      progress: (idx * 0.17) % 1,
      speed: 0.0035 + (idx % 4) * 0.0015,
      size: 2.0 + (idx % 3) * 0.5,
      color: idx % 3 === 2 ? 'amber' : 'cyan',
      reverse: idx % 2 === 1,
    }))

    // Initialize floating stardust / atmospheric depth particles
    const particleColors: ('cyan' | 'purple' | 'blue')[] = ['cyan', 'purple', 'blue', 'cyan']
    const particles: FloatingParticle[] = Array.from({ length: 32 }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.35,
      vy: -0.2 - Math.random() * 0.35,
      radius: 0.8 + Math.random() * 1.6,
      alpha: 0.2 + Math.random() * 0.55,
      pulseSpeed: 1.0 + Math.random() * 2.0,
      pulseOffset: Math.random() * Math.PI * 2,
      color: particleColors[i % particleColors.length],
    }))

    // Visibility change handling
    const handleVisibilityChange = () => {
      isVisible = !document.hidden
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    const startTime = performance.now()

    function render(currentTime: number) {
      if (!isVisible) {
        animationFrameId = requestAnimationFrame(render)
        return
      }

      const elapsed = (currentTime - startTime) * 0.001

      // Smooth mouse lerping
      mouseCurrentX += (mouseTargetX - mouseCurrentX) * 0.06
      mouseCurrentY += (mouseTargetY - mouseCurrentY) * 0.06

      // Parallax update on map image
      if (mapImage && !prefersReducedMotion) {
        const panX = mouseCurrentX * 12
        const panY = mouseCurrentY * 8
        mapImage.style.transform = `translate3d(${panX}px, ${panY}px, 0)`
      }

      ctx?.clearRect(0, 0, width, height)

      // 1. Draw Flowing Digital Mesh Waves near bottom
      if (!prefersReducedMotion && ctx) {
        const waveBaseY = height * 0.84
        const waveCount = 3
        for (let w = 0; w < waveCount; w++) {
          const wavePhase = elapsed * (0.6 + w * 0.25) + w * 1.8
          const waveAmp = 12 + w * 7
          const waveFreq = 0.004 + w * 0.002
          const yOffset = w * 18

          ctx.beginPath()
          for (let x = 0; x <= width; x += 15) {
            const y =
              waveBaseY +
              yOffset +
              Math.sin(x * waveFreq + wavePhase) * waveAmp +
              Math.cos(x * 0.002 - wavePhase * 0.7) * 8
            if (x === 0) {
              ctx.moveTo(x, y)
            } else {
              ctx.lineTo(x, y)
            }
          }

          const grad = ctx.createLinearGradient(0, waveBaseY, width, waveBaseY)
          if (w === 0) {
            grad.addColorStop(0, 'rgba(56, 189, 248, 0.02)')
            grad.addColorStop(0.5, 'rgba(0, 242, 254, 0.28)')
            grad.addColorStop(1, 'rgba(192, 132, 252, 0.04)')
          } else if (w === 1) {
            grad.addColorStop(0, 'rgba(168, 85, 247, 0.02)')
            grad.addColorStop(0.5, 'rgba(192, 132, 252, 0.20)')
            grad.addColorStop(1, 'rgba(56, 189, 248, 0.03)')
          } else {
            grad.addColorStop(0, 'rgba(0, 242, 254, 0.01)')
            grad.addColorStop(0.6, 'rgba(56, 189, 248, 0.16)')
            grad.addColorStop(1, 'rgba(147, 51, 234, 0.02)')
          }

          ctx.strokeStyle = grad
          ctx.lineWidth = 1.2
          ctx.stroke()
        }
      }

      // 2. Draw Floating Atmospheric Particles
      if (!prefersReducedMotion && ctx) {
        particles.forEach((p) => {
          p.x += p.vx
          p.y += p.vy

          // Wrap edges
          if (p.x < 0) p.x = width
          if (p.x > width) p.x = 0
          if (p.y < 0) p.y = height
          if (p.y > height) p.y = 0

          const pAlpha = p.alpha * (0.7 + Math.sin(elapsed * p.pulseSpeed + p.pulseOffset) * 0.3)
          const pColor = p.color === 'cyan' ? '0, 242, 254' : p.color === 'purple' ? '192, 132, 252' : '96, 165, 250'

          ctx.beginPath()
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
          ctx.fillStyle = `rgba(${pColor}, ${pAlpha.toFixed(2)})`
          ctx.fill()
        })
      }

      // Calculate node screen positions
      const screenNodes = NETWORK_NODES.map((node) => {
        const x = node.x * width
        const y = node.y * height

        // Distance to pointer for interactive highlighting
        const dist = Math.hypot(x - canvasPointerX, y - canvasPointerY)
        const isNearby = isMouseOver && dist < 120
        const hoverIntensity = isNearby ? Math.max(0, 1 - dist / 120) : 0

        return {
          ...node,
          screenX: x,
          screenY: y,
          hoverIntensity,
        }
      })

      // 3. Draw Connection Lines
      CONNECTIONS.forEach((conn) => {
        const n1 = screenNodes[conn.from]
        const n2 = screenNodes[conn.to]
        if (!n1 || !n2 || !ctx) return

        const midX = (n1.screenX + n2.screenX) / 2
        const midY = (n1.screenY + n2.screenY) / 2
        const dx = n2.screenX - n1.screenX
        const dy = n2.screenY - n1.screenY
        const cpX = midX - dy * conn.curvature
        const cpY = midY + dx * conn.curvature

        const lineHover = Math.max(n1.hoverIntensity, n2.hoverIntensity)
        const baseAlpha = 0.22 + lineHover * 0.35

        ctx.beginPath()
        ctx.moveTo(n1.screenX, n1.screenY)
        ctx.quadraticCurveTo(cpX, cpY, n2.screenX, n2.screenY)
        ctx.strokeStyle = `rgba(56, 189, 248, ${baseAlpha.toFixed(2)})`
        ctx.lineWidth = 1.0 + lineHover * 0.8
        ctx.stroke()
      })

      // 4. Draw Moving Pulses (Traveling packets)
      if (!prefersReducedMotion) {
        pulses.forEach((pulse) => {
          pulse.progress += pulse.speed
          if (pulse.progress > 1) {
            pulse.progress = 0
          }

          const conn = CONNECTIONS[pulse.connectionIndex]
          const n1 = screenNodes[pulse.reverse ? conn.to : conn.from]
          const n2 = screenNodes[pulse.reverse ? conn.from : conn.to]
          if (!n1 || !n2 || !ctx) return

          const t = pulse.progress
          const midX = (n1.screenX + n2.screenX) / 2
          const midY = (n1.screenY + n2.screenY) / 2
          const dx = n2.screenX - n1.screenX
          const dy = n2.screenY - n1.screenY
          const cpX = midX - dy * conn.curvature
          const cpY = midY + dx * conn.curvature

          // Quadratic Bezier interpolation: B(t) = (1-t)^2*P0 + 2*(1-t)*t*P1 + t^2*P2
          const oneMinusT = 1 - t
          const px = oneMinusT * oneMinusT * n1.screenX + 2 * oneMinusT * t * cpX + t * t * n2.screenX
          const py = oneMinusT * oneMinusT * n1.screenY + 2 * oneMinusT * t * cpY + t * t * n2.screenY

          const colorTheme = COLOR_MAP[pulse.color as keyof typeof COLOR_MAP] || COLOR_MAP.cyan

          // Pulse glow aura
          const grad = ctx.createRadialGradient(px, py, 0, px, py, pulse.size * 3.5)
          grad.addColorStop(0, colorTheme.core)
          grad.addColorStop(0.4, colorTheme.pulse)
          grad.addColorStop(1, 'transparent')

          ctx.beginPath()
          ctx.arc(px, py, pulse.size * 3.5, 0, Math.PI * 2)
          ctx.fillStyle = grad
          ctx.fill()

          // Pulse bright core
          ctx.beginPath()
          ctx.arc(px, py, pulse.size, 0, Math.PI * 2)
          ctx.fillStyle = colorTheme.core
          ctx.fill()
        })
      }

      // 5. Draw Network Nodes (Hubs)
      screenNodes.forEach((node) => {
        if (!ctx) return
        const colorTheme = COLOR_MAP[node.color as keyof typeof COLOR_MAP] || COLOR_MAP.cyan

        // Breathing pulse
        const breath = prefersReducedMotion
          ? 1
          : 0.85 + Math.sin(elapsed * node.pulseSpeed + node.pulseOffset) * 0.25
        const currentRadius = (node.radius + node.hoverIntensity * 2.5) * breath

        // Outer halo
        const haloRadius = currentRadius * 3.2
        const haloGrad = ctx.createRadialGradient(
          node.screenX,
          node.screenY,
          0,
          node.screenX,
          node.screenY,
          haloRadius,
        )
        haloGrad.addColorStop(0, colorTheme.halo)
        haloGrad.addColorStop(1, 'transparent')

        ctx.beginPath()
        ctx.arc(node.screenX, node.screenY, haloRadius, 0, Math.PI * 2)
        ctx.fillStyle = haloGrad
        ctx.fill()

        // Inner glowing body
        ctx.beginPath()
        ctx.arc(node.screenX, node.screenY, currentRadius, 0, Math.PI * 2)
        ctx.fillStyle = colorTheme.glow
        ctx.fill()

        // Center bright pinpoint
        ctx.beginPath()
        ctx.arc(node.screenX, node.screenY, Math.max(1.2, currentRadius * 0.45), 0, Math.PI * 2)
        ctx.fillStyle = colorTheme.core
        ctx.fill()
      })

      // 6. Subtle Interactive Pointer Beacon
      if (isMouseOver && canvasPointerX > 0 && ctx && !prefersReducedMotion) {
        const mouseGrad = ctx.createRadialGradient(
          canvasPointerX,
          canvasPointerY,
          0,
          canvasPointerX,
          canvasPointerY,
          90,
        )
        mouseGrad.addColorStop(0, 'rgba(56, 189, 248, 0.18)')
        mouseGrad.addColorStop(0.5, 'rgba(0, 242, 254, 0.06)')
        mouseGrad.addColorStop(1, 'transparent')

        ctx.beginPath()
        ctx.arc(canvasPointerX, canvasPointerY, 90, 0, Math.PI * 2)
        ctx.fillStyle = mouseGrad
        ctx.fill()
      }

      animationFrameId = requestAnimationFrame(render)
    }

    animationFrameId = requestAnimationFrame(render)

    return () => {
      cancelAnimationFrame(animationFrameId)
      window.removeEventListener('resize', resizeCanvas)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (parentAside) {
        parentAside.removeEventListener('pointermove', handlePointerMove)
        parentAside.removeEventListener('pointerleave', handlePointerLeave)
      }
    }
  }, [])

  return (
    <div className="digital-world-map-wrapper" ref={containerRef} aria-hidden="true">
      {/* 1. Base Map Image Layer with cinematic floating animation */}
      <div
        className="digital-world-map-image"
        ref={mapImageRef}
        style={{ backgroundImage: `url(${worldMapAsset})` }}
      />

      {/* 2. Interactive Network Canvas (connections, pulses, glowing hubs, floating particles, mesh waves) */}
      <canvas className="digital-world-map-canvas" ref={canvasRef} />

      {/* 3. Ambient Shimmer & Atmospheric Light */}
      <div className="digital-world-map-shimmer" />

      {/* 4. Dark Atmospheric Overlay Mask to protect text readability */}
      <div className="digital-world-map-overlay" />
    </div>
  )
}
