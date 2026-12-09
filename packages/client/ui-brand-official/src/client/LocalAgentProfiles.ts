import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { readMarketWorkspace, writeMarketWorkspace } from './MarketWorkspace.tsx'

export type LocalAgentSource = 'codex' | 'workbuddy'
export type AgentSuggestion = { name: string; duties: string; skills: string[] }
export type LocalAgentProfile = AgentSuggestion & { id: string; source: LocalAgentSource }

const scope = 'local-agent-profiles'

export function readLocalAgentProfiles(accountId: string): LocalAgentProfile[] {
  const { profiles } = readMarketWorkspace(scope, accountId)
  return Array.isArray(profiles) ? profiles.filter(isLocalAgentProfile) : []
}

function isLocalAgentProfile(value: unknown): value is LocalAgentProfile {
  if (!value || typeof value !== 'object') return false
  const profile = value as Partial<LocalAgentProfile>
  return typeof profile.id === 'string' && profile.id.startsWith('local-agent-')
    && (profile.source === 'codex' || profile.source === 'workbuddy')
    && typeof profile.name === 'string' && typeof profile.duties === 'string'
    && Array.isArray(profile.skills) && profile.skills.length > 0
    && profile.skills.every(skill => typeof skill === 'string')
}

function skillGroup(source: LocalAgentSource, skills: string[]) {
  return JSON.stringify([source, [...new Set(skills)].sort()])
}

export function createLocalAgentProfiles(accountId: string, source: LocalAgentSource, suggestions: AgentSuggestion[]) {
  const profiles = readLocalAgentProfiles(accountId)
  const groups = new Set(profiles.map(profile => skillGroup(profile.source, profile.skills)))
  const created: LocalAgentProfile[] = []
  for (const suggestion of suggestions) {
    const group = skillGroup(source, suggestion.skills)
    if (groups.has(group)) continue
    groups.add(group)
    created.push({ ...suggestion, source, id: 'local-agent-' + randomUUID() })
  }

  const next = [...profiles, ...created]
  if (created.length && !writeMarketWorkspace(scope, accountId, { profiles: next })) {
    throw new Error('无法保存本机 Agent，请重试。')
  }
  return { profiles: next, created }
}
