const localAgentId = /^local-agent-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const skillId = /^[a-z0-9][a-z0-9_-]{0,79}$/i

/** Only the selected account's validated Agent fields cross from Electron to its Host. */
export function localAgentProfileRecord(input: unknown) {
  if (!input || typeof input !== 'object') throw new Error('Agent 配置无效。')
  const { id, name, duties, source, skills, instructions } = input as Record<string, unknown>
  if (typeof id !== 'string' || !localAgentId.test(id) || typeof name !== 'string' || !name.trim() || name.length > 160
    || typeof duties !== 'string' || !duties.trim() || duties.length > 2000 || (source !== 'codex' && source !== 'workbuddy' && source !== 'local')
    || !Array.isArray(skills) || skills.length > 160
    || (source === 'local' ? skills.length !== 0 || typeof instructions !== 'string' || !instructions.trim() || instructions.length > 4000
      : skills.length < 1)
    || !skills.every(skill => typeof skill === 'string' && skillId.test(skill))) {
    throw new Error('Agent 配置无效，请重新扫描。')
  }
  return { id, name, duties, source, skills, ...(source === 'local' && { instructions }) }
}
