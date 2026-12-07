/** Pure spatial helpers kept independent from Leaflet's browser runtime. */

import type { EcologyStation } from '@deepseek-ai/dsh-api-pisces-ecology/types'

type Point = readonly [number, number]

function collectCoordinates(value: unknown, output: Point[]): void {
  if (!Array.isArray(value)) return
  if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    output.push([value[0], value[1]])
    return
  }
  for (const item of value) collectCoordinates(item, output)
}

export function boundaryLines(text: string | null): readonly Point[][] {
  if (text === null) return []
  try {
    const value: unknown = JSON.parse(text)
    if (value === null || typeof value !== 'object') return []
    const root = value as { features?: unknown[]; geometry?: { coordinates?: unknown } }
    const geometries = Array.isArray(root.features)
      ? root.features.map(feature => (feature as { geometry?: { coordinates?: unknown } }).geometry?.coordinates)
      : [root.geometry?.coordinates]
    return geometries.flatMap((coordinates) => {
      const points: Point[] = []
      collectCoordinates(coordinates, points)
      return points.length > 1 ? [points] : []
    })
  } catch { return [] }
}

export function stationTone(station: EcologyStation): 'restore' | 'control' | 'reference' {
  const text = `${station.unit} ${station.zone} ${station.section}`.toLowerCase()
  if (text.includes('对照') || text.includes('control')) return 'control'
  if (text.includes('参照') || text.includes('reference')) return 'reference'
  return 'restore'
}
