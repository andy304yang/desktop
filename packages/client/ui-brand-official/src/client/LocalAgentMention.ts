import { createElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { callMarket, marketSessionChanged } from './MarketBridge.ts'
import { readLocalAgentProfiles, type LocalAgentProfile } from './LocalAgentProfiles.ts'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    'sprix-local-agent': { readonly name: string }
  }
}

const sourceName = '我的 Agent'
const refPattern = /^(local-agent-[0-9a-f-]{36})\|(.+)$/i
type LocalAgentBridge = { bindLocalAgent(accountId: string, profile: LocalAgentProfile): Promise<void> }

function nameOf(ref: string) {
  return refPattern.exec(ref)?.[2] ?? 'Agent'
}

function formatName(name: string) {
  return name.replace(/[\[\]\r\n]/g, ' ').trim()
}

const mentionRule: UserTextRule<'sprix-local-agent'> = {
  id: 'sprix-local-agent',
  order: 9,
  match(text, from) {
    const pattern = /@\[([^\]\r\n]+)\]\(sprix:local-agent-[a-f0-9-]{36}\)/gi
    pattern.lastIndex = from
    const match = pattern.exec(text)
    if (match?.[1] === undefined) return undefined
    return { id: 'sprix-local-agent', start: match.index, end: pattern.lastIndex, data: { name: match[1] } }
  },
}

export function registerLocalAgentMention(ctx: Context) {
  const source: InputTriggerSource = {
    trigger: '@',
    name: sourceName,
    order: -10,
    async candidates(_session, { query, quoted, drilled, signal }) {
      if (quoted || drilled) return []
      const account = await callMarket<{ id: string } | null>('accountProfile').catch(() => null)
      if (!account || signal.aborted) return []
      const term = query.trim().normalize('NFKC').toLowerCase()
      return readLocalAgentProfiles(account.id).filter(profile => [profile.name, profile.duties].some(text =>
        text.normalize('NFKC').toLowerCase().includes(term)))
        .map(profile => ({ name: formatName(profile.name), description: profile.duties, value: profile.id }))
    },
    onPick({ candidate }) {
      if (!candidate.value) return undefined
      return { insert: {
        source: sourceName, ref: candidate.value + '|' + candidate.name, label: candidate.name,
        clipboardText: '@' + candidate.name,
      } }
    },
    codec: {
      clipboardText: ref => '@' + nameOf(ref),
      async serialize(ref, signal) {
        const account = await callMarket<{ id: string } | null>('accountProfile')
        signal.throwIfAborted()
        const id = refPattern.exec(ref)?.[1]
        const profile = account && readLocalAgentProfiles(account.id).find(candidate => candidate.id === id)
        if (!account || !profile) throw new Error('该 Agent 已不可用，请重新选择。')
        const bridge = (window as Window & { sprixSkills?: LocalAgentBridge }).sprixSkills
        if (!bridge?.bindLocalAgent) throw new Error('本机 Agent 服务未启动。')
        let changed = false
        const accountChanged = () => { changed = true }
        window.addEventListener(marketSessionChanged, accountChanged)
        try {
          await bridge.bindLocalAgent(account.id, profile)
          signal.throwIfAborted()
          if (changed) throw new Error('当前账号已变更，请重新选择 Agent。')
          return '@[' + formatName(profile.name) + '](sprix:' + profile.id + ')'
        } finally {
          window.removeEventListener(marketSessionChanged, accountChanged)
        }
      },
    },
  }

  ctx.effect(() => ctx.inputTriggers.registerSource(source), 'Sprix local Agent @ source')
  ctx.effect(() => ctx.uiConversation.userText.register(mentionRule), 'Sprix local Agent mention text')
  ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node', key: 'sprix-local-agent', priority: 100,
  }, ({ node }) => createElement('strong', null, '@' + node.data.name)))
}
