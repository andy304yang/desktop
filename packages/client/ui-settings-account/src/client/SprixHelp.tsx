import { Modal, SprixGuideCarousel } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AccountTranslate } from './locales.ts'

export function SprixHelp({ close, t }: { close: () => void; t: AccountTranslate }) {
  return <Modal open title={t('sprixHelpTitle')} closeLabel={t('sprixCloseHelp')} onClose={close}>
    <SprixGuideCarousel t={t} />
  </Modal>
}
