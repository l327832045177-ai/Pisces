import { describe, expect, it } from 'vitest'
import { assessmentSelectionSchema } from '../src/assessment-selection.ts'

describe('project ecosystem selection boundary', () => {
  it('accepts multiple ecosystems and a separate project-wide assessment', () => {
    const value = { version: 1, ecosystems: ['seagrass', 'mangrove', 'tidal_flat', 'bay', 'estuary'], composite: true }
    expect(assessmentSelectionSchema.parse(value)).toEqual(value)
    expect(assessmentSelectionSchema.parse({ version: 1, ecosystems: [], composite: true }).composite).toBe(true)
  })
  it.each([
    { version: 1, ecosystems: [], composite: false },
    { version: 1, ecosystems: ['coral'], composite: false },
    { version: 1, ecosystems: ['bay', 'bay'], composite: false },
    { version: 1, ecosystems: ['bay'], composite: 'false' },
    { version: 2, ecosystems: ['bay'], composite: false },
    { version: 1, ecosystems: ['bay'], composite: false, weights: {} },
  ])('rejects an invalid selection before files are written: %j', (value) => {
    expect(assessmentSelectionSchema.safeParse(value).success).toBe(false)
  })
})
