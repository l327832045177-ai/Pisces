/** Articulated overhead patrols. Joint constraints adapted from ascii-sharks (LICENSE.ascii-sharks). */
export type SharkKind = 'hammerhead' | 'tiger' | 'classic'
type Point = { x: number; y: number }
type Route = readonly (readonly [number, number])[]

const profiles = [
  { kind: 'hammerhead', start: [0.39, 0.22], heading: 0.24, scale: 1, speed: 0.20,
    route: [[0.73, 0.28], [0.82, 0.55], [0.41, 0.83], [-0.4, 0.61], [0.18, 0.17]] },
  { kind: 'tiger', start: [0.66, 0.77], heading: -2.94, scale: 0.84, speed: 0.18,
    route: [[0.26, 0.69], [0.11, 0.42], [0.58, 0.51], [1.4, 0.22], [0.77, 0.81]] },
  { kind: 'classic', start: [0.15, 0.68], heading: -0.78, scale: 0.70, speed: 0.24,
    route: [[0.38, 0.49], [0.61, 0.52], [0.88, 0.77], [0.52, 1.45], [0.09, 0.80]] },
] as const

/** Read a required element of the fixed-size animation tables. */
export function elementAt<T>(values: readonly T[], index: number): T {
  const value = values[index]
  if (value === undefined) throw new RangeError('Missing animation element at index ' + index)
  return value
}

function clamp(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value))
}

/** Head steers towards successive destinations. Backbone joints follow with a bounded turn per link. */
export class Shark {
  readonly kind: SharkKind
  readonly length: number
  readonly spine: Point[]
  readonly speed: number
  phase: number
  private readonly backbone: Point[]
  private readonly route: Route
  private readonly width: number
  private readonly height: number
  private heading: number
  private destination = 0
  private wakeClock = 0

  constructor(profile: typeof profiles[number], width: number, height: number, phase: number) {
    this.width = width
    this.height = height
    this.length = Math.min(410, Math.sqrt(width * height) * 0.39, width * 0.63, height * 0.55) * profile.scale
    this.speed = this.length * profile.speed
    this.kind = profile.kind
    this.phase = phase
    this.heading = profile.heading
    this.route = profile.route
    // Frame the opening pose on narrow screens too, before the first border crossings.
    const tailOffsetX = -Math.cos(this.heading) * this.length
    const inset = this.length * 0.08
    const startX = Math.max(inset - Math.min(0, tailOffsetX),
      Math.min(width - inset - Math.max(0, tailOffsetX), profile.start[0] * width))
    const step = this.length / 19
    this.backbone = Array.from({ length: 20 }, (_, k) => ({
      x: startX - Math.cos(this.heading) * k * step,
      y: profile.start[1] * height - Math.sin(this.heading) * k * step,
    }))
    this.spine = this.backbone.map(point => ({ ...point }))
    this.pose()
  }

  private pose(): void {
    const head = elementAt(this.backbone, 0)
    Object.assign(elementAt(this.spine, 0), head)
    const segment = this.length / (this.spine.length - 1)
    for (let i = 1; i < this.spine.length; i++) {
      const s = i / (this.spine.length - 1)
      const a = elementAt(this.backbone, i - 1)
      const b = elementAt(this.backbone, i)
      const wave = (0.025 + 0.78 * s * s) * Math.sin(this.phase - 7.8 * s)
      const angle = Math.atan2(b.y - a.y, b.x - a.x) + wave
      const joint = elementAt(this.spine, i)
      const prev = elementAt(this.spine, i - 1)
      joint.x = prev.x + segment * Math.cos(angle)
      joint.y = prev.y + segment * Math.sin(angle)
    }
  }

  /** Advance the head, solve the spine, and shed a wake cell from the moving tail. */
  advance(dt: number, wake: Wake[]): void {
    const head = elementAt(this.backbone, 0)
    const target = elementAt(this.route, this.destination)
    const dx = target[0] * this.width - head.x
    const dy = target[1] * this.height - head.y
    if (Math.hypot(dx, dy) < Math.max(this.length * 0.24, this.speed * 0.65)) {
      this.destination = (this.destination + 1) % this.route.length
    }
    const desired = Math.atan2(dy, dx) + 0.13 * Math.sin(this.phase * 0.19)
    const difference = desired - this.heading
    this.heading += clamp(Math.atan2(Math.sin(difference), Math.cos(difference)), dt * 0.7)
    head.x += Math.cos(this.heading) * this.speed * dt
    head.y += Math.sin(this.heading) * this.speed * dt
    const segment = this.length / (this.backbone.length - 1)
    let angle = this.heading + Math.PI
    for (let i = 1; i < this.backbone.length; i++) {
      const joint = elementAt(this.backbone, i)
      const prev = elementAt(this.backbone, i - 1)
      const bend = Math.atan2(joint.y - prev.y, joint.x - prev.x) - angle
      angle += clamp(Math.atan2(Math.sin(bend), Math.cos(bend)), 0.14)
      joint.x = prev.x + segment * Math.cos(angle)
      joint.y = prev.y + segment * Math.sin(angle)
    }
    this.phase += dt * (2.5 + this.speed / this.length * 3)
    this.pose()
    this.wakeClock += dt
    if (this.wakeClock >= 0.25) {
      this.wakeClock -= 0.25
      const tail = elementAt(this.spine, this.spine.length - 1)
      const flick = Math.sin(this.phase - 7.8)
      const spread = this.length * flick * 0.05
      wake.push({ x: tail.x - Math.sin(angle) * spread, y: tail.y + Math.cos(angle) * spread,
        vx: Math.cos(angle) * 3 - Math.sin(angle) * spread * 0.5,
        vy: Math.sin(angle) * 3 + Math.cos(angle) * spread * 0.5,
        age: 0, life: 1.7 + Math.abs(flick) * 0.8, glyph: Math.abs(flick) > 0.8 ? ':' : '.' })
    }
  }
}

type Wake = Point & { vx: number; vy: number; age: number; life: number; glyph: string }

/** Per-viewport simulation in CSS pixels, independent of pixel density and frame rate. */
export class Shoal {
  readonly sharks: Shark[]
  readonly wake: Wake[] = []

  constructor(width: number, height: number) {
    this.sharks = profiles.map((profile, i) => new Shark(profile, width, height, 1.2 + i * 1.9))
  }

  /** Integrate one short time step and discard dissipated wakes. */
  step(dt: number): void {
    for (let i = this.wake.length - 1; i >= 0; i--) {
      const p = elementAt(this.wake, i)
      p.age += dt
      if (p.age >= p.life) this.wake.splice(i, 1)
      else { p.x += p.vx * dt; p.y += p.vy * dt }
    }
    for (const shark of this.sharks) shark.advance(dt, this.wake)
  }
}
