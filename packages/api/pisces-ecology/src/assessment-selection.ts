/** Validation for the project-owned ecosystem selection saved in its manifest. */
import { z } from 'zod'

/** The six available evaluation capabilities; composite is an additional scope. */
export const assessmentSelectionSchema = z.object({
  version: z.literal(1),
  ecosystems: z.array(z.enum(['seagrass', 'mangrove', 'tidal_flat', 'bay', 'estuary'])),
  composite: z.boolean(),
}).strict().refine(value => new Set(value.ecosystems).size === value.ecosystems.length
  && (value.ecosystems.length > 0 || value.composite), 'Select at least one distinct assessment type')
