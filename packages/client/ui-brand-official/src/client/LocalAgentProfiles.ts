import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { readMarketWorkspace, writeMarketWorkspace } from './MarketWorkspace.tsx'

/** External hosts whose skills can be imported. */
export type LocalAgentSource = 'codex' | 'workbuddy'
/** Editable details from a local analysis. */
export type AgentSuggestion = { name: string; duties: string; skills: string[] }
/** Account-local identity. Its id never identifies a marketplace executor. */
export type LocalAgentProfile = AgentSuggestion & { id: string; source: LocalAgentSource | 'local'; instructions?: string }

const scope = 'local-agent-profiles'

/** Load profiles eligible for the mention picker.
 * @param accountId - Current account.
 * @returns Valid profiles in creation order.
 */
export function readLocalAgentProfiles(accountId: string): LocalAgentProfile[] {
  const { profiles } = readMarketWorkspace(scope, accountId)
  return Array.isArray(profiles) ? profiles.filter(isLocalAgentProfile) : []
}

function isLocalAgentProfile(value: unknown): value is LocalAgentProfile {
  if (!value || typeof value !== 'object') return false
  const profile = value as Partial<LocalAgentProfile>
  return typeof profile.id === 'string' && profile.id.startsWith('local-agent-')
    && (profile.source === 'codex' || profile.source === 'workbuddy' || profile.source === 'local')
    && typeof profile.name === 'string' && typeof profile.duties === 'string'
    && Array.isArray(profile.skills) && (profile.source === 'local'
    ? typeof profile.instructions === 'string' && !!profile.instructions.trim() && profile.skills.length === 0
    : profile.skills.length > 0)
    && profile.skills.every(skill => typeof skill === 'string')
}

function skillGroup(source: LocalAgentProfile['source'], skills: string[]) {
  return JSON.stringify([source, [...new Set(skills)].sort()])
}

/** Import skill groups which do not already exist for this host.
 * @param accountId - Current account.
 * @param source - Host of the scanned skills.
 * @param suggestions - Selected groups.
 * @returns All profiles and the new subset.
 */
export function createLocalAgentProfiles(accountId: string, source: LocalAgentSource, suggestions: AgentSuggestion[]): {
  profiles: LocalAgentProfile[]
  created: LocalAgentProfile[]
} {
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

/** Save a local identity and its initial working instructions as a single record.
 * @param accountId - Current account.
 * @param draft - Validated name, duties and instructions.
 * @returns The updated list and the selected profile, or a failure key.
 */
export function createPersonalAgent(accountId: string, draft: { name: string; duties: string; instructions: string }):
  'agent.duplicate' | 'agent.storage' | { profiles: LocalAgentProfile[]; profile: LocalAgentProfile } {
  const profiles = readLocalAgentProfiles(accountId)
  if (profiles.some(item => item.name === draft.name)) return 'agent.duplicate'
  const profile: LocalAgentProfile = { ...draft, id: 'local-agent-' + randomUUID(), source: 'local', skills: [] }
  profiles.push(profile)
  if (!writeMarketWorkspace(scope, accountId, { profiles })) return 'agent.storage'
  return { profiles, profile }
}

/** Invalidate the cached runtime profile before editing the picker's copy. Historical messages keep their original labels.
 * @param accountId - Current account.
 * @param profile - Profile the user inspected.
 * @param name - Replacement name, or null for confirmed removal.
 * @returns Remaining profiles or a localized failure key.
 */
export async function reviseLocalAgent(accountId: string, profile: LocalAgentProfile, name: string | null):
Promise<LocalAgentProfile[] | 'agent.duplicate' | 'agent.storage'> {
  const api = (window as Window & { sprixSkills?: {
    invalidateLocalAgent(accountId: string, profile: LocalAgentProfile): Promise<void>
  } }).sprixSkills
  if (!api?.invalidateLocalAgent) return 'agent.storage'
  const current = readLocalAgentProfiles(accountId)
  if (!current.some(item => item.id === profile.id && item.name === profile.name)) return 'agent.storage'
  if (name !== null && (!name.trim() || name.length > 160 || current.some(item => item.id !== profile.id && item.name === name))) {
    return 'agent.duplicate'
  }
  try { await api.invalidateLocalAgent(accountId, profile) }
  catch { return 'agent.storage' }
  if (JSON.stringify(current) !== JSON.stringify(readLocalAgentProfiles(accountId))) return 'agent.storage'
  const next = name === null ? current.filter(item => item.id !== profile.id)
    : current.map(item => item.id === profile.id ? { ...item, name } : item)
  return writeMarketWorkspace(scope, accountId, { profiles: next }) ? next : 'agent.storage'
}
