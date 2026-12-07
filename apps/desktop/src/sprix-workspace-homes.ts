import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const validAccount = /^\d{10}$/

export interface SprixPermissionReset {
  readonly epoch: string
  readonly resetDefault: boolean
}

export async function readSprixPermissionReset(home: string): Promise<SprixPermissionReset | undefined> {
  const raw = await readOptional(join(home, 'sprix-permission-reset.json'))
  if (raw === undefined) return undefined
  const state = JSON.parse(raw) as Partial<SprixPermissionReset>
  if (!state || typeof state.epoch !== 'string' || !/^[0-9a-f-]{36}$/i.test(state.epoch)
    || typeof state.resetDefault !== 'boolean') throw new Error('无法核对 Sprix 设备权限状态。')
  return { epoch: state.epoch, resetDefault: state.resetDefault }
}

export async function writeSprixPermissionReset(home: string, reset: SprixPermissionReset): Promise<void> {
  await writePrivateRecord(join(home, 'sprix-permission-reset.json'), reset)
}

async function writePrivateRecord(target: string, value: object): Promise<void> {
  const temporary = target + '.' + randomUUID()
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
    await rename(temporary, target)
  } finally { await rm(temporary, { force: true }) }
}

/** Track ownership of the permission setting stored in the shared Host profile. */
export function sprixPermissionOwner(profile: string, userData: string) {
  const path = join(profile, 'sprix-permission-owner.json')
  const installation = createHash('sha256').update(userData).digest('hex')
  const previouslyBound = readOptional(join(userData, 'sprix-test-chat-account'))
  return {
    async requiresReset(accountId: string): Promise<boolean> {
      const record = await readOptional(path)
      // Migrate existing settings only when the account was already bound when
      // this process started. A marker written by a new login is insufficient.
      if (record === undefined) return await previouslyBound !== accountId
      try {
        const saved = JSON.parse(record) as { accountId?: string; installation?: string } | null
        return saved?.accountId !== accountId || saved.installation !== installation
      } catch {
        return true
      }
    },
    async confirm(accountId: string): Promise<void> {
      await writePrivateRecord(path, { accountId, installation })
    },
  }
}

async function readOptional(path: string): Promise<string | undefined> {
  try { return await readFile(path, 'utf8') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

/** Select a Host data root without moving the existing projects or physical files. */
export class SprixWorkspaceHomes {
  private readonly legacyOwnerPath: string
  private readonly root: string
  private readonly previousAccount: Promise<string | undefined>

  constructor(userData: string, private readonly legacyHome: string) {
    this.legacyOwnerPath = join(userData, 'sprix-legacy-workspace-owner')
    this.root = join(userData, 'sprix-workspace-homes')
    // Only an authenticated account that already owned a desktop session before
    // launch can adopt the legacy home. A new login never claims unowned history.
    this.previousAccount = readOptional(join(userData, 'sprix-test-chat-account'))
  }

  async forAccount(accountId: string | undefined): Promise<string> {
    if (accountId !== undefined && !validAccount.test(accountId)) throw new Error('Sprix 工作区账号无效。')
    const home = join(this.root, accountId ?? 'signed-out')
    if (accountId !== undefined) {
      let owner = await readOptional(this.legacyOwnerPath)
      if (owner === undefined && await this.previousAccount === accountId) {
        // The current client also writes the login marker. An existing account home
        // proves the account already has its own data directory.
        try {
          if ((await stat(home)).isDirectory()) return home
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        try { await writeFile(this.legacyOwnerPath, accountId, { flag: 'wx', mode: 0o600 }) }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
        owner = await readOptional(this.legacyOwnerPath)
      }
      if (owner === accountId) return this.legacyHome
    }
    await mkdir(home, { recursive: true, mode: 0o700 })
    return home
  }
}
