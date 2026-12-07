/** Brand occupant of the conversation hero frame. */
import type { ReactNode } from 'react'
import type { HeroFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { OceanField } from './OceanField.tsx'

/** Frame owner state and the wrapped conversation content. */
export type PixelWhaleProps = HeroFrameOwnerProps & { children: ReactNode }

/** Mount the shoal only while the blank home is visible.
 * @param props - Home state and content supplied by the conversation slot.
 * @returns The background and the original controls in their natural stacking order.
 */
export function PixelWhale({ hero, children }: PixelWhaleProps) {
  return <>{hero && <OceanField />}{children}</>
}
