import type { HeroBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SprixBrandMark } from '@deepseek-ai/dsh-client-ui-primitives'

/**
 * Render the bundled website icon at the size requested by the workbench.
 * @param props - The brand slot's geometry.
 * @returns The decorative Sprix brand mark.
 */
export function OfficialBrandMark({ size, className }: HeroBrandMarkOwnerProps) {
  return <SprixBrandMark data-product-brand-mark size={size} className={className} />
}
