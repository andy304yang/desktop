import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

interface GuideRecord {
  readonly accountId: string
  readonly sessionId: string
  readonly shown: boolean
}

// A cancelled logout or phone change leaves the same workspace open. Recheck its
// owner before continuing, and never report a skipped write as a successful receipt.
export async function welcomeAccount(
  verify: () => Promise<string | undefined>,
  sessionEnd: () => Promise<boolean> | undefined,
) {
  for (;;) {
    const pending = sessionEnd()
    if (pending) {
      if (await pending) throw new Error('Desktop session ended')
      continue
    }
    const id = await verify()
    if (sessionEnd()) continue
    if (!id) throw new Error('Desktop welcome account unavailable')
    return id
  }
}

/** One welcome per desktop installation, with an account-owned reservation. */
export function desktopGettingStarted(userData: string) {
  const path = join(userData, 'sprix-getting-started.json')
  let operations = Promise.resolve()

  async function read(): Promise<GuideRecord | undefined> {
    const contents = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (contents === undefined) return undefined
    const value = JSON.parse(contents) as GuideRecord
    if (!value || typeof value.shown !== 'boolean' || !/^\d{10}$/.test(value.accountId)
      || !/^session-[0-9a-f-]{36}$/.test(value.sessionId)) throw new Error('Invalid desktop welcome record')
    return value
  }

  async function write(value: GuideRecord): Promise<void> {
    const temporary = path + '.' + randomUUID()
    try {
      await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
      await rename(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }
  }

  function ordered<T>(operation: () => Promise<T>): Promise<T> {
    const next = operations.then(operation)
    operations = next.then(() => undefined, () => undefined)
    return next
  }

  return {
    reserve(accountId: string) {
      return ordered(async () => {
        const current = await read()
        if (current) return !current.shown && current.accountId === accountId ? current.sessionId : undefined
        const sessionId = 'session-' + randomUUID()
        await write({ accountId, sessionId, shown: false })
        return sessionId
      })
    },
    displayed(accountId: string, sessionId: string) {
      return ordered(async () => {
        const current = await read()
        if (!current || current.accountId !== accountId || current.sessionId !== sessionId) {
          throw new Error('Desktop welcome reservation does not match')
        }
        if (!current.shown) await write({ ...current, shown: true })
      })
    },
  }
}
