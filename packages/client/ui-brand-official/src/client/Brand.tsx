import type { HeroBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import sprixIcon from './assets/sprix-icon.svg'

/**
 * Render the bundled website icon at the size requested by the workbench.
 * @param props - The brand slot's geometry.
 * @returns The decorative Sprix brand mark.
 */
export function OfficialBrandMark({ size, className }: HeroBrandMarkOwnerProps) {
  return <img data-product-brand-mark src={sprixIcon} alt="" className={className} width={size} height={size} draggable={false} />
}
