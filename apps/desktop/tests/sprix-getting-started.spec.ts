import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { desktopGettingStarted } from '../src/sprix-getting-started.ts'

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
      await guide.displayed(second, id)
      expect(await desktopGettingStarted(profile).reserve(first)).toBe(id)
      expect(await guide.reserve(second)).toBeUndefined()
      await guide.displayed(first, id)
      expect(await desktopGettingStarted(profile).reserve(first)).toBeUndefined()
      expect(await desktopGettingStarted(profile).reserve(second)).toBeUndefined()
      expect(await desktopGettingStarted(otherInstallation).reserve(second)).toMatch(/^session-/)
    } finally {
      await Promise.all([profile, otherInstallation].map(path => rm(path, { recursive: true, force: true })))
    }
  })
})
