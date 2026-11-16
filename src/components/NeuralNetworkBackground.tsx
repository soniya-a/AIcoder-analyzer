import { useEffect, useRef } from 'react'

interface AmbientParticle {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  baseAlpha: number
  pulseSpeed: number
  pulsePhase: number
}

/**
 * Restrained, elegant ambient background for the application dashboard.
 * Subtle lavender, cool blue, and white ambient atmospheric depth with very
 * low-density, gentle cyan ambient particles.
 * No visible network mesh, no connecting lines, no distracting floating circles.
 */
export function NeuralNetworkBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let animationFrameId: number
    let width = 0
    let height = 0
    let isTabVisible = !document.hidden
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let particles: AmbientParticle[] = []

    function resizeCanvas() {
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      width = rect.width
      height = rect.height

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)

      // Extremely low-density: ~12-16 soft ambient specks
      const count = width < 768 ? 10 : 16
      particles = []
      for (let i = 0; i < count; i++) {
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.2,
          vy: -0.1 - Math.random() * 0.15,
          radius: 1.0 + Math.random() * 1.5,
          baseAlpha: 0.12 + Math.random() * 0.22,
          pulseSpeed: 0.8 + Math.random() * 1.2,
          pulsePhase: Math.random() * Math.PI * 2,
        })
      }
    }

    resizeCanvas()
    window.addEventListener('resize', resizeCanvas, { passive: true })

    const handleVisibilityChange = () => {
      isTabVisible = !document.hidden
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    let lastTime = performance.now()

    function render(currentTime: number) {
      if (!isTabVisible || prefersReduced) {
        animationFrameId = requestAnimationFrame(render)
        return
      }

      const delta = Math.min((currentTime - lastTime) * 0.001, 0.1)
      lastTime = currentTime

      ctx?.clearRect(0, 0, width, height)

      // Render gentle cyan ambient particles
      if (ctx) {
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i]
          p.x += p.vx
          p.y += p.vy
          p.pulsePhase += p.pulseSpeed * delta

          // Wrap edges smoothly
          if (p.x < 0) p.x = width
          if (p.x > width) p.x = 0
          if (p.y < 0) p.y = height
          if (p.y > height) p.y = 0

          const alpha = p.baseAlpha * (0.8 + 0.2 * Math.sin(p.pulsePhase))

          ctx.beginPath()
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
          ctx.fillStyle = `rgba(56, 189, 248, ${alpha.toFixed(3)})`
          ctx.fill()
        }
      }

      animationFrameId = requestAnimationFrame(render)
    }

    if (!prefersReduced) {
      animationFrameId = requestAnimationFrame(render)
    }

    return () => {
      cancelAnimationFrame(animationFrameId)
      window.removeEventListener('resize', resizeCanvas)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  return (
    <div className="ambient-background-wrap" aria-hidden="true">
      {/* 1. Subtle lavender and cool blue atmospheric depth gradients */}
      <div className="ambient-gradient-layer" />
      {/* 2. Extremely low-density gentle particle canvas */}
      <canvas className="ambient-particles-canvas" ref={canvasRef} />
    </div>
  )
}
