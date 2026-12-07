import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEventMap } from '@deepseek-ai/dsh-session/types'
import { chatNode } from './common.ts'

type MarketNotice = SessionEventMap['sprix/market-settlement' | 'sprix/market-publication' | 'sprix/market-execution']

declare module '../contract/chat-nodes.ts' {
  interface ChatNodeDataMap {
    'sprix-settlement': MarketNotice
  }
}

export const sprixSettlementDefinition: ConversationNodeDefinition<MarketNotice> = {
  kind: 'sprix-settlement',
  target: 'chat',
  match: event => event.type === 'sprix/market-settlement' || event.type === 'sprix/market-publication' || event.type === 'sprix/market-execution'
    ? { id: event.data.eventId, role: 'start' } : null,
  start: (_context, { event }) => {
    if (event.type !== 'sprix/market-settlement' && event.type !== 'sprix/market-publication' && event.type !== 'sprix/market-execution') {
      throw new Error('Expected a Sprix market notice')
    }
    return event.data
  },
  update: ({ state }) => state,
  buildViewNode: context => context.start && context.state
    ? chatNode(context, 'sprix-settlement', context.start.event.seq, context.state, { location: { kind: 'session' } })
    : null,
}
