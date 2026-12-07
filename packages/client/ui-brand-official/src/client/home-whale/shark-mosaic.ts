/** Top-down body profiles and spine-space sampling adapted from ascii-sharks (LICENSE.ascii-sharks). */
import { elementAt, type Shark, type SharkKind, type Shoal } from './shoal.ts'

const anatomy = {
  hammerhead: { pectoral: [0.17, 0.40, 0.50, 0.23], tail: 0.125, shoulder: 0.099 },
  tiger: { pectoral: [0.15, 0.42, 0.53, 0.25], tail: 0.11, shoulder: 0.114 },
  classic: { pectoral: [0.15, 0.43, 0.55, 0.26], tail: 0.105, shoulder: 0.106 },
} as const

// Each level has a translucent base and a separate ink. The shoulder reads darker than the flank.
const pigments = {
  classic: ['#cedbdd', '#a5b7b6', '#778e8f', '#4e666d', '#31434c'],
  tiger: ['#e5dcc9', '#cbb79d', '#b39676', '#916e52', '#665043'],
  hammerhead: ['#d3e1e7', '#adc9d2', '#84a9b8', '#5d849a', '#36576d'],
} as const
const glyphs = '.,:;+*x%S8#@'
type Swatch = { tile: string; ink: string; glyph: string; size: number }

function swatches(kind: SharkKind, dark: boolean): Swatch[] {
  const stops = pigments[kind].map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)))
  return Array.from({ length: 32 }, (_, i) => {
    const t = i / 31
    const band = Math.min(3, Math.floor(t * 4))
    const color = elementAt(stops, band).map((a, c) => {
      const v = a + (elementAt(elementAt(stops, band + 1), c) - a) * (t * 4 - band)
      return Math.round(dark ? v + (244 - v) * 0.18 : v)
    })
    const ink = color.map(c => Math.round(dark ? c + (255 - c) * (0.38 + t * 0.32) : c * (0.80 - t * 0.25)))
    return { tile: 'rgba(' + color.join(',') + ',' + (0.23 + 0.69 * t) + ')',
      ink: 'rgba(' + ink.join(',') + ',' + (0.56 + 0.42 * t) + ')',
      glyph: glyphs.charAt(Math.round(t * (glyphs.length - 1))), size: Math.min(1, 0.54 + 0.75 * t) }
  })
}

function halfWidth(kind: SharkKind, s: number): number {
  const shoulder = anatomy[kind].shoulder
  if (kind === 'hammerhead' && s < 0.13) return 0.044
  if (s < 0.13) return shoulder * 0.86 * Math.pow(Math.sin(s * Math.PI / 0.26), kind === 'tiger' ? 0.45 : 0.94)
  if (s < 0.30) {
    const neck = kind === 'hammerhead' ? 0.044 : shoulder * 0.86
    const t = (s - 0.13) / 0.17
    return neck + (shoulder - neck) * t * t * (3 - 2 * t)
  }
  if (s < 0.84) return 0.019 + (shoulder - 0.019) * ((0.84 - s) / 0.54) ** 1.25
  const k = (s - 0.84) / 0.16
  return 0.019 * (1 - k) + 0.012 * Math.sin(Math.PI * k)
}

/** Optical density in material coordinates. A negative sample is transparent water. */
function density(kind: SharkKind, s: number, v: number): number {
  const r = Math.abs(v)
  const shape = anatomy[kind]
  if (kind === 'hammerhead' && r < 0.193) {
    const cross = r / 0.193
    const front = 0.009 * cross * cross + 0.008 * Math.max(0, 1 - cross * 8)
    if (s >= front && s < front + 0.083 * (1 - 0.29 * cross ** 4)) {
      if (cross > 0.91 && s < front + 0.041) return 0.92
      return 0.76 - 0.31 * cross + 0.09 * Math.sin((s - front) * 54)
    }
  }
  const width = halfWidth(kind, s)
  if (r < width) {
    const across = r / width
    let tone = 0.79 - 0.50 * across ** 1.65 + v / width * 0.11 - 0.18 * s * s
    if (s > 0.32 && s < 0.51 && across < (0.51 - s) * 1.8) tone += v < 0 ? -0.18 : 0.23
    if (kind === 'tiger' && s > 0.14 && s < 0.81) {
      const stripe = Math.cos(2 * Math.PI * (s * 10.4 + across * 0.42 + 0.08 * Math.sin(s * 27)))
      tone += stripe > 0.42 ? 0.24 * (1 - across * 0.45) : -0.12
    }
    if (kind !== 'hammerhead' && s > 0.092 && s < 0.12 && across > 0.62 && across < 0.9) return 1
    if (s > 0.18 && s < 0.28 && across > 0.55 && Math.cos(s * 223 + across * 2) > 0.45) tone += 0.19
    return tone
  }
  const [lead, trail, tip, reach] = shape.pectoral
  const k = r / reach
  if (k <= 1 && s >= lead + (tip - lead) * k && s <= trail + (tip - trail) * k ** 1.8) {
    return 0.58 - 0.39 * k + (v > 0 ? 0.04 : -0.04)
  }
  const pelvic = r / 0.083
  if (pelvic < 1 && s > 0.56 + 0.14 * pelvic && s < 0.65 + 0.05 * pelvic) return 0.48 - 0.22 * pelvic
  const lobe = r / (shape.tail * (v < 0 ? 1 : 0.83))
  if (lobe < 1 && s > 0.83 + 0.168 * lobe && s < 0.95 + 0.048 * lobe * lobe) return 0.58 - 0.36 * lobe
  return -1
}

function drawShark(ctx: CanvasRenderingContext2D, shark: Shark, pitch: number, palette: Swatch[], width: number, height: number): void {
  const { spine, length, kind } = shark
  const links = spine.slice(1).map((b, i) => {
    const a = elementAt(spine, i)
    const dx = b.x - a.x
    const dy = b.y - a.y
    return { x: a.x, y: a.y, dx, dy, inv: 1 / (dx * dx + dy * dy) }
  })
  const reach = length * 0.267
  const xs = spine.map(p => p.x)
  const ys = spine.map(p => p.y)
  const left = Math.max(0, Math.floor((Math.min(...xs) - reach) / pitch))
  const top = Math.max(0, Math.floor((Math.min(...ys) - reach) / pitch))
  const right = Math.min(Math.ceil(width / pitch), Math.ceil((Math.max(...xs) + reach) / pitch))
  const bottom = Math.min(Math.ceil(height / pitch), Math.ceil((Math.max(...ys) + reach) / pitch))
  for (let row = top; row < bottom; row++) {
    for (let col = left; col < right; col++) {
      const x = (col + 0.5) * pitch
      const y = (row + 0.5) * pitch
      let nearest = reach * reach
      let s = -1
      let side = 1
      for (let i = 0; i < links.length; i++) {
        const link = elementAt(links, i)
        const rx = x - link.x
        const ry = y - link.y
        const along = (rx * link.dx + ry * link.dy) * link.inv
        const u = Math.max(0, Math.min(1, along))
        const d2 = (rx - u * link.dx) ** 2 + (ry - u * link.dy) ** 2
        if (d2 >= nearest) continue
        nearest = d2
        s = (i + ((i === 0 && along < 0) || (i === links.length - 1 && along > 1) ? along : u)) / links.length
        side = link.dx * ry - link.dy * rx < 0 ? -1 : 1
      }
      if (s < 0 || s > 1) continue
      const v = side * Math.sqrt(nearest) / length
      const shade = density(kind, s, v)
      if (shade < 0) continue
      // Body-anchored grain travels with the animal while the screen grid stays upright.
      const grain = Math.sin(Math.round(s * 63) * 23.7 + Math.round(v * 69) * 17.1) * 0.065
      const swatch = elementAt(palette, Math.max(0, Math.min(31, Math.round((shade + grain) * 31))))
      const size = pitch * swatch.size
      ctx.fillStyle = swatch.tile
      ctx.fillRect(x - size / 2, y - size / 2, size, size)
      ctx.fillStyle = swatch.ink
      ctx.fillText(swatch.glyph, x, y + pitch * 0.035)
    }
  }
}

/** Create the drawing function for one theme. Only animal and wake cells receive paint.
 * @param dark - Whether the surface uses the dark palette.
 * @returns A painter using CSS-pixel viewport dimensions.
 */
export function mosaicPainter(dark: boolean) {
  const palette = { hammerhead: swatches('hammerhead', dark), tiger: swatches('tiger', dark), classic: swatches('classic', dark) }
  return (ctx: CanvasRenderingContext2D, scene: Shoal, width: number, height: number): void => {
    const pitch = Math.max(2.8, Math.min(6.5, elementAt(scene.sharks, 0).length / 57))
    ctx.clearRect(0, 0, width, height)
    ctx.font = '600 ' + pitch * 1.05 + 'px Consolas, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = dark ? '#98bccb' : '#74949e'
    for (const p of scene.wake) {
      const x = (Math.floor(p.x / pitch) + 0.5) * pitch
      const y = (Math.floor(p.y / pitch) + 0.5) * pitch
      ctx.globalAlpha = 0.52 * (1 - p.age / p.life) ** 1.5
      ctx.fillRect(x - pitch / 4, y - pitch / 4, pitch / 2, pitch / 2)
      ctx.fillText(p.glyph, x, y)
    }
    ctx.globalAlpha = 1
    for (const shark of scene.sharks) drawShark(ctx, shark, pitch, palette[shark.kind], width, height)
  }
}
