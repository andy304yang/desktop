import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { desktopGettingStarted, welcomeAccount } from '../src/sprix-getting-started.ts'

describe('desktop welcome reservation', () => {
  it('uses one reservation after retry, and consumes it only after its owner displays it', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'sprix-welcome-'))
    const otherInstallation = await mkdtemp(join(tmpdir(), 'sprix-welcome-'))
    const first = '9000000001'
    const second = '9000000002'
    try {
      const guide = desktopGettingStarted(profile)
      const [id, duplicate] = await Promise.all([guide.reserve(first), guide.reserve(first)])
      if (!id) throw new Error('Missing welcome reservation')
      expect(duplicate).toBe(id)
      await expect(guide.displayed(second, id)).rejects.toThrow()
      await expect(guide.displayed(first, 'wrong')).rejects.toThrow()
      expect(await desktopGettingStarted(profile).reserve(first)).toBe(id)
      expect(await guide.reserve(second)).toBeUndefined()
      await guide.displayed(first, id)
      await guide.displayed(first, id)
      expect(await desktopGettingStarted(profile).reserve(first)).toBeUndefined()
      expect(await desktopGettingStarted(profile).reserve(second)).toBeUndefined()
      expect(await desktopGettingStarted(otherInstallation).reserve(second)).toMatch(/^session-/)
    } finally {
      await Promise.all([profile, otherInstallation].map(path => rm(path, { recursive: true, force: true })))
    }
  })
})

it.each([false, true])('settles an overlapping logout before acknowledging the guide (confirmed=%s)', async (confirmed) => {
  const profile = await mkdtemp(join(tmpdir(), 'sprix-welcome-'))
  try {
    const owner = '9000000001'
    const guide = desktopGettingStarted(profile)
    const reservation = await guide.reserve(owner)
    if (!reservation) throw new Error('Missing welcome reservation')
    const verification = Promise.withResolvers<string>()
    const logout = Promise.withResolvers<boolean>()
    let pending: Promise<boolean> | undefined
    let checks = 0
    const receipt = welcomeAccount(async () => ++checks === 1 ? verification.promise : owner, () => pending)
      .then(id => guide.displayed(id, reservation))
    pending = logout.promise.finally(() => { pending = undefined })
    verification.resolve(owner)
    await new Promise(resolve => setImmediate(resolve))
    expect(await guide.reserve(owner)).toBe(reservation)
    logout.resolve(confirmed)
    if (confirmed) await expect(receipt).rejects.toThrow()
    else await receipt
    expect(await desktopGettingStarted(profile).reserve(owner)).toBe(confirmed ? reservation : undefined)
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
})
