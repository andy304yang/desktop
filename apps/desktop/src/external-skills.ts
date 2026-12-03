import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export function resolveExternalSkillRoots(environment: NodeJS.ProcessEnv) {
  const home = homedir()
  return [
    { source: 'Codex', directory: resolve(environment.CODEX_HOME || join(home, '.codex'), 'skills') },
    { source: 'WorkBuddy', directory: join(home, '.workbuddy', 'skills') },
  ]
}

export async function listExternalSkills(externalSkillRoots: ReturnType<typeof resolveExternalSkillRoots>) {
  return Promise.all(externalSkillRoots.map(async ({ source, directory }) => {
    let names: string[]
    try {
      names = await readdir(directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { source, names: [] }
      throw error
    }
    const bundles = await Promise.all(names.filter(name => !name.startsWith('.')).map(async name => {
      try {
        return (await stat(join(directory, name, 'SKILL.md'))).isFile() ? name : null
      } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) return null
        throw error
      }
    }))
    return { source, names: bundles.filter((name): name is string => name !== null).sort() }
  }))
}
