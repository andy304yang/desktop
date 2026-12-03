// A trusted remote browser uses the same Host settings service as loopback:
// appearance preferences persist in the
// Host profile patch across reloads and independent browser contexts.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  acknowledgeReloadConnectionLoss,
  launchWebScaffold, watchConsole, webSnapshotMode,
  type WebScaffold,
} from './scaffold.ts'
import { openSettings, ZH_BROWSER_LOCALE } from './support.ts'

const MODE = webSnapshotMode()

describe.skipIf(MODE === 'record')('web e2e: trusted remote host preferences', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({
      remoteAuthority: 'remote.localhost',
    })
    browser = await chromium.launch()
    page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      locale: ZH_BROWSER_LOCALE,
    })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('#root', { timeout: 30_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  /** Reload the page and absorb the one expected reload-time connection loss. */
  async function reloadPage(): Promise<void> {
    const warnings = tripwire.warnings.length
    await page.reload({ waitUntil: 'load' })
    acknowledgeReloadConnectionLoss(tripwire, warnings)
  }

  it('persists appearance across reloads and browser contexts', async () => {
    await page.emulateMedia({ colorScheme: 'light' })
    const settingsPath = join(scaffold.harnessHome, 'profiles', 'scaffold', 'cordis.patch.yml')
    await openSettings(page, 'zh')
    const dialog = page.getByRole('dialog', { name: '设置' })
    await dialog.getByRole('button', { name: '深色', exact: true }).click()
    await expect.poll(() => page.locator('body').getAttribute('data-ds-dark-theme')).toBe('')
    await expect.poll(() => readFile(settingsPath, 'utf8'), { timeout: 10_000 })
      .toContain('preference: dark')

    await reloadPage()
    await expect.poll(() => page.locator('body').getAttribute('data-ds-dark-theme'), { timeout: 15_000 }).toBe('')
    expect(tripwire.warnings).toEqual([])
    expect(tripwire.pageErrors).toEqual([])

    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      locale: ZH_BROWSER_LOCALE,
      colorScheme: 'light',
    })
    try {
      const freshPage = await context.newPage()
      const freshTripwire = watchConsole(freshPage)
      await freshPage.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await expect.poll(
        () => freshPage.locator('body').getAttribute('data-ds-dark-theme'),
        { timeout: 15_000 },
      ).toBe('')
      expect(freshTripwire.warnings).toEqual([])
      expect(freshTripwire.pageErrors).toEqual([])
    } finally {
      await context.close()
    }
  }, 180_000)
})
