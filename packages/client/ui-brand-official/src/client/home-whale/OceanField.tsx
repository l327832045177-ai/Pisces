/** Ambient square-cell scene owned by the blank conversation frame. */
import { useEffect, useRef } from 'react'
import { Shoal } from './shoal.ts'
import { mosaicPainter } from './shark-mosaic.ts'
import css from './PixelWhale.module.css'

function attachOcean(canvas: HTMLCanvasElement): () => void {
  const canvasContext = canvas.getContext('2d')
  if (!canvasContext) return () => {}
  const context = canvasContext
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let width = 0
  let height = 0
  let scene: Shoal
  let visible = true
  let frame = 0
  let previous = 0
  let painter = mosaicPainter(document.body.hasAttribute('data-ds-dark-theme'))

  function paint(): void {
    if (width && height) painter(context, scene, width, height)
  }
  function tick(time: number): void {
    frame = requestAnimationFrame(tick)
    const elapsed = time - previous
    if (elapsed < 1000 / 30 - 0.5) return
    const dt = Math.min(0.10, elapsed / 1000)
    const steps = Math.ceil(dt * 60)
    for (let i = 0; i < steps; i++) scene.step(dt / steps)
    previous = time
    paint()
  }
  function resume(): void {
    cancelAnimationFrame(frame)
    if (!width || !height || !visible || document.hidden) return
    paint()
    previous = performance.now()
    if (!motion.matches) frame = requestAnimationFrame(tick)
  }
  function resize(): void {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const ratio = Math.min(devicePixelRatio || 1, 2)
    if (width === w && height === h && canvas.width === Math.round(w * ratio) && canvas.height === Math.round(h * ratio)) return
    if (w !== width || h !== height) scene = new Shoal(w, h)
    width = w
    height = h
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(h * ratio)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    resume()
  }
  const size = new ResizeObserver(resize)
  const visibility = new IntersectionObserver(([entry]) => { visible = Boolean(entry?.isIntersecting); resume() })
  const theme = new MutationObserver(() => { painter = mosaicPainter(document.body.hasAttribute('data-ds-dark-theme')); resume() })
  size.observe(canvas)
  visibility.observe(canvas)
  theme.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
  motion.addEventListener('change', resume)
  document.addEventListener('visibilitychange', resume)
  resize()
  return () => {
    cancelAnimationFrame(frame)
    size.disconnect()
    visibility.disconnect()
    theme.disconnect()
    motion.removeEventListener('change', resume)
    document.removeEventListener('visibilitychange', resume)
  }
}

/** Transparent decoration underneath the native composer. */
export function OceanField() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (ref.current && typeof ResizeObserver === 'function' && typeof IntersectionObserver === 'function') return attachOcean(ref.current)
    return undefined
  }, [])
  return <canvas aria-hidden="true" className={css.ocean} ref={ref} data-ocean-scene="" />
}
