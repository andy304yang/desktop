import { Modal, SprixGuideCarousel } from '@deepseek-ai/dsh-client-ui-primitives'

export function SprixHelp({ close }: { close: () => void }) {
  return <Modal open title="帮助与说明" closeLabel="关闭帮助" onClose={close}>
    <SprixGuideCarousel />
  </Modal>
}
