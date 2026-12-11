/** The General section: one column rendering feature-owned item contributions. */
import type { ClientEntries } from '@deepseek-ai/dsh-client-modules/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './GeneralSection.module.css'

interface SyncDiagnostics {
  hooks: { clientSync: ClientEntries['state'] }
  retrySync: () => void
}

/** Full component props: section owner share plus item render share. */
export type GeneralSectionComponentProps =
  PropsRuntime<'settings.section'> & PropsRenderSlots<'settings.general.item'> & PropsLocale<'settings'> & InjectFace<SyncDiagnostics>

/**
 * Render the General section content column.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the section element tree.
 */
export function GeneralSection({ renderSlot, useClientSync, retrySync, t }: GeneralSectionComponentProps) {
  const { failures, syncing } = useClientSync(state => state)
  return (
    <div className={css.section}>
      {failures.length > 0 && <div className={css.syncFailure} data-client-sync-failure>
        <div role="alert">{t('sync.failed')}</div>
        <ul>{failures.map(({ id, message }) => <li key={id}>{id}: {message}</li>)}</ul>
        <Button variant="outline" size="sm" loading={syncing} onClick={retrySync}>{t('sync.retry')}</Button>
      </div>}
      {renderSlot('settings.general.item', {})}
    </div>
  )
}
