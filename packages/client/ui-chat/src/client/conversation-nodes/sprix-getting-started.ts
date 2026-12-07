import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { chatNode } from './common.ts'

declare module '../contract/chat-nodes.ts' {
  interface ChatNodeDataMap {
    'sprix-getting-started': true
  }
}

export const sprixGettingStartedDefinition: ConversationNodeDefinition<true> = {
  kind: 'sprix-getting-started',
  target: 'chat',
  match: event => event.type === 'sprix/getting-started' ? { id: 'getting-started', role: 'start' } : null,
  start: () => true,
  update: ({ state }) => state,
  buildViewNode: context => context.start
    ? chatNode(context, 'sprix-getting-started', context.start.event.seq, true, { location: { kind: 'session' } })
    : null,
}
