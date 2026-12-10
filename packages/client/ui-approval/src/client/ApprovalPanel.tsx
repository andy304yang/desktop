/** Composer adapter for one pending tool-approval waterfall. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PendingApproval, type ApprovalComposerProps } from './contract/slots.ts'

type ApprovalPresentation = Pick<ApprovalComposerProps, 'renderFactorySlot' | 'resolveReason' | 't'> & {
  matched: PendingApproval
}

/**
 * Render the shared card using the tool approval's one-shot decision policy.
 * @param props Selector-matched request and standard Slot props.
 * @returns The approval composer takeover.
 */
export function ApprovalPanel(props: ApprovalPresentation) {
  const approval = props.matched
  const reason = approval.displayReason === undefined ? approval.reason : props.resolveReason(approval.displayReason)
  return props.renderFactorySlot('conversation.approval.card', {
    requestKey: approval.key,
    title: reason ?? props.t('escalation', { toolName: approval.toolName }),
    ...(approval.callId === undefined ? {} : { callId: approval.callId }),
    canAnswer: () => approval.answerable,
    onAllow: () => approval.answer('allowed-once'),
    onReject: () => approval.answer('rejected'),
  })
}

/**
 * Keep the desktop composer mounted while the current request is actionable.
 * @param props - Session-owned status, factory, and localized copy.
 * @returns The pending approval card when this Session owns it.
 */
export function DesktopApprovalDock({ sessionId, useSessionStatus, renderFactorySlot, resolveReason, t }:
PropsRuntime<'conversation.input.dock'> & Pick<ApprovalPresentation, 'renderFactorySlot' | 'resolveReason'> & PropsLocale<'approval'>) {
  const approval = useSessionStatus(snapshot => snapshot.get(sessionId)?.pendingInteraction)
  return approval instanceof PendingApproval
    ? <InlineApproval matched={approval} renderFactorySlot={renderFactorySlot} resolveReason={resolveReason} t={t} />
    : null
}

function InlineApproval(props: ApprovalPresentation) {
  const dock = useRef<HTMLDivElement>(null)
  const [tail, setTail] = useState<Element | null>()
  useLayoutEffect(() => {
    // Keep the session-scoped factory while placing its card in this conversation's scroll flow.
    setTail(dock.current?.closest('[data-conversation-scroll]')?.querySelector(':scope > [data-sprix-transcript-tail]') ?? null)
  }, [])

  const card = <ApprovalPanel {...props} />
  return <div ref={dock}>{tail ? createPortal(card, tail) : tail === null ? card : null}</div>
}
