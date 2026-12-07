import { PiscesMarkShape } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the PISCES mark with the presentation requested by its host surface.
 * @param props - Host-supplied mark presentation.
 * @returns the PISCES zodiac glyph.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  const edge = Number(size) > 0 ? Number(size) : 24
  return (
    <svg width={edge} height={edge} viewBox="0 0 64 64" role="img" aria-label="PISCES">
      <PiscesMarkShape />
    </svg>
  )
}

/**
 * Render the PISCES wordmark without its independently slotted mark.
 * @returns the PISCES name wordmark.
 */
export function OfficialBrandName() {
  return (
    <span
      style={{
        fontSize: 15,
        fontWeight: 500,
        letterSpacing: '0.16em',
        textTransform: 'uppercase',
        lineHeight: 1,
      }}
    >
      PISCES
    </span>
  )
}
