import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { readSprixPermissionReset, sprixPermissionOwner, SprixWorkspaceHomes, writeSprixPermissionReset } from '../src/sprix-workspace-homes.ts'

it('retains the verified legacy workspace for its owner and separates later accounts', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'sprix-homes-'))
  try {
    const owner = '1000000001'
    const second = '1000000002'
    const legacy = join(userData, 'legacy-home')
    const marker = join(userData, 'sprix-test-chat-account')
    await mkdir(legacy)
    await writeFile(join(legacy, 'local-chat'), 'legacy content')
    await writeFile(marker, owner)
    const homes = new SprixWorkspaceHomes(userData, legacy)

    const signedOut = await homes.forAccount(undefined)
    expect(signedOut).not.toBe(legacy)
    await expect(readFile(join(signedOut, 'local-chat'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await homes.forAccount(owner)).toBe(legacy)
    const secondHome = await homes.forAccount(second)
    expect(secondHome).not.toBe(legacy)
    await expect(readFile(join(secondHome, 'local-chat'))).rejects.toMatchObject({ code: 'ENOENT' })
    await writeFile(marker, second)

    const restarted = new SprixWorkspaceHomes(userData, legacy)
    expect(await restarted.forAccount(second)).toBe(secondHome)
    expect(await restarted.forAccount(owner)).toBe(legacy)
    expect(await readFile(join(legacy, 'local-chat'), 'utf8')).toBe('legacy content')
  } finally { await rm(userData, { recursive: true, force: true }) }
})

it('never assigns previously unowned data to a new account', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'sprix-homes-'))
  try {
    const legacy = join(userData, 'unowned-home')
    const homes = new SprixWorkspaceHomes(userData, legacy)
    const accountId = '1000000001'
    const home = await homes.forAccount(accountId)
    expect(home).not.toBe(legacy)
    await writeFile(join(home, 'local-chat'), 'account conversation')
    await writeFile(join(userData, 'sprix-test-chat-account'), accountId)
    expect(await new SprixWorkspaceHomes(userData, legacy).forAccount(accountId)).toBe(home)
    expect(await readFile(join(home, 'local-chat'), 'utf8')).toBe('account conversation')
    await expect(readFile(join(userData, 'sprix-legacy-workspace-owner'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(homes.forAccount('../other')).rejects.toThrow('工作区账号无效')
  } finally { await rm(userData, { recursive: true, force: true }) }
})

it('persists a completed default reset without losing the epoch needed by inactive sessions', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sprix-permissions-'))
  try {
    const epoch = '6d9801a9-5336-445b-86d6-16090d5afad8'
    expect(await readSprixPermissionReset(home)).toBeUndefined()
    await writeSprixPermissionReset(home, { epoch, resetDefault: true })
    expect(await readSprixPermissionReset(home)).toEqual({ epoch, resetDefault: true })
    await writeSprixPermissionReset(home, { epoch, resetDefault: false })
    expect(await readSprixPermissionReset(home)).toEqual({ epoch, resetDefault: false })
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('preserves a verified account permission setting across restarts and resets for another account or installation', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sprix-permission-owner-'))
  try {
    const profile = join(home, 'profile')
    const original = join(home, 'first-installation')
    const another = join(home, 'second-installation')
    const first = '1000000001'
    const second = '1000000002'
    await Promise.all([profile, original, another].map(path => mkdir(path)))
    const newInstallation = sprixPermissionOwner(profile, original)
    await expect(newInstallation.requiresReset(first)).resolves.toBe(true)
    await writeFile(join(original, 'sprix-test-chat-account'), first)
    await expect(newInstallation.requiresReset(first)).resolves.toBe(true)
    const restarted = sprixPermissionOwner(profile, original)
    await expect(restarted.requiresReset(first)).resolves.toBe(false)
    await restarted.confirm(first)
    await expect(sprixPermissionOwner(profile, original).requiresReset(first)).resolves.toBe(false)
    await expect(restarted.requiresReset(second)).resolves.toBe(true)
    await writeFile(join(another, 'sprix-test-chat-account'), first)
    await expect(sprixPermissionOwner(profile, another).requiresReset(first)).resolves.toBe(true)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
