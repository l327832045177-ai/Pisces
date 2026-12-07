import { describe, expect, it } from 'vitest'
import { Shoal } from '../src/client/home-whale/shoal.ts'
import { mosaicPainter } from '../src/client/home-whale/shark-mosaic.ts'

describe('home shoal', () => {
  it('keeps link lengths fixed while its tail swings relative to its first joint', () => {
    const shoal = new Shoal(1200, 900)
    const shark = shoal.sharks[0]!
    const swings: number[] = []
    for (let n = 0; n < 210; n++) {
      shoal.step(1 / 60)
      const [a, b] = shark.spine
      const direction = Math.atan2(b!.y - a!.y, b!.x - a!.x)
      const tail = shark.spine.at(-1)!
      swings.push(((tail.y - a!.y) * Math.cos(direction) - (tail.x - a!.x) * Math.sin(direction)) / shark.length)
      for (let i = 1; i < shark.spine.length; i++) {
        const p = shark.spine[i - 1]!, q = shark.spine[i]!
        expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeCloseTo(shark.length / 19, 7)
      }
    }
    expect(Math.max(...swings) - Math.min(...swings)).toBeGreaterThan(0.13)
  })

  it('cruises below the composer and beyond the shoreline with a finite wake', () => {
    const scene = new Shoal(1200, 900)
    const outside = new Set<string>()
    const returned = new Set<string>()
    let crossedCenter = false
    for (let i = 0; i < 60 * 120; i++) {
      scene.step(1 / 60)
      for (const shark of scene.sharks) {
        const { x, y } = shark.spine[0]!
        if (x < 0 || x > 1200 || y < 0 || y > 900) outside.add(shark.kind)
        else if (outside.has(shark.kind)) returned.add(shark.kind)
        if (Math.abs(x - 600) < 180 && Math.abs(y - 450) < 65) crossedCenter = true
      }
    }
    expect(crossedCenter).toBe(true)
    expect(returned.size).toBe(3)
    expect(scene.wake.length).toBeLessThanOrEqual(33)
    expect(scene.wake.every(p => p.age < p.life)).toBe(true)
  })

  it.each([[1160, 900], [390, 844], [800, 320]])('leaves over 80 percent of the %i by %i grid empty', (w, h) => {
    const scene = new Shoal(w, h)
    const paint = mosaicPainter(false)
    let area = 0
    let squares = 0
    let glyphs = 0
    const inks = new Set<string>()
    const ctx = { fillStyle: '', clearRect() {}, fillText() { glyphs++; inks.add(this.fillStyle) },
      fillRect(_x: number, _y: number, width: number, height: number) {
        expect(width).toBe(height)
        area += width * height
        squares++
      } }
    for (let sample = 0; sample < 8; sample++) {
      area = 0
      paint(ctx as unknown as CanvasRenderingContext2D, scene, w, h)
      expect(area / (w * h)).toBeLessThan(0.20)
      for (let i = 0; i < 90; i++) scene.step(1 / 60)
    }
    expect(squares).toBe(glyphs)
    expect(inks.size).toBeGreaterThan(35)
  })
})
