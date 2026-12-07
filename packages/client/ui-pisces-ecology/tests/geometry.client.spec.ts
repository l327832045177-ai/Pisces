import { describe, expect, it } from 'vitest'
import type { EcologyStation } from '@deepseek-ai/dsh-api-pisces-ecology/types'
import { boundaryLines, stationTone } from '../src/client/geometry.ts'

const station = (overrides: Partial<EcologyStation>): EcologyStation => ({
  code: 'S01', unit: '', zone: '', section: '', quadrant: '', lon: 120, lat: 30, areaM2: null, note: '', ...overrides,
})

describe('Pisces ecology map projection inputs', () => {
  it('extracts polygon coordinates from a GeoJSON feature collection', () => {
    const geojson = JSON.stringify({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[120, 30], [121, 30], [121, 31], [120, 30]]] } }],
    })
    expect(boundaryLines(geojson)).toEqual([[[120, 30], [121, 30], [121, 31], [120, 30]]])
  })

  it('fails closed for an invalid boundary and classifies station roles', () => {
    expect(boundaryLines('{')).toEqual([])
    expect(stationTone(station({ zone: '对照区' }))).toBe('control')
    expect(stationTone(station({ unit: 'Reference transect' }))).toBe('reference')
    expect(stationTone(station({ zone: '修复区' }))).toBe('restore')
  })
})
