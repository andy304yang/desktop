/** Real profile, Remote, bundle scripts and Cordis slots: page-local client lifecycle without navigation. */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { appendFile, cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { chromium, type Page } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, launchWebScaffold,
  seedSession, watchConsole, webSnapshotMode,
} from './scaffold.ts'
import { connectFreshWorkspace, openSettings, newEnglishPage, saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const FIXTURE = fileURLToPath(new URL('./fixtures/plugins/fixture-live-client', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/client-plugin-live', import.meta.url))
const SESSION_ACTION_EXPECTED = join(EXPECTED, 'session-actions.expected.md')
const SESSION_SEED = fileURLToPath(new URL('../../../snapshots/web/seeded-history/session.v3.jsonl', import.meta.url))
const SESSION_TITLE = 'Session action extension'

async function openGeneralSettings(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'load' })
  await openSettings(page, 'zh')
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('button', { name: '通用设置', exact: true }).click()
  return dialog
}

it('keeps ordered legacy Session menu rows before Archive and removes them with their fiber', async () => {
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [join(FIXTURE, 'package.json')] })
  onTestFinished(() => scaffold.close())
  const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd)
  const sessionId = await seedSession(scaffold, await readFile(SESSION_SEED, 'utf8'), 'session-c4421b66-252e-44c0-80ed-6e320abeba25')
  await workspace.attachSession(sessionId)
  await scaffold.ctx.sessionController.rename({ sessionId, title: SESSION_TITLE })
  const entryId = await scaffold.ctx.loader.create({ name: '@fixture/live-client' })
  const browser = await chromium.launch()
  try {
    const page = await newEnglishPage(browser)
    const console = watchConsole(page)
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-menu-actions'))
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    const row = page.getByRole('treeitem').filter({ has: page.getByText(SESSION_TITLE, { exact: true }) })
    await row.waitFor({ timeout: 20_000 })
    const trigger = row.getByRole('button', { name: `Session actions for ${SESSION_TITLE}` })

    const trailing = row.locator('[data-session-trailing]')
    const observations: { stage: string; icons: string[]; time: boolean; pinned: boolean; actions: boolean }[] = []
    const observe = async (stage: string, iconsVisible: boolean, actionsVisible: boolean, target = row,
      timeVisible = iconsVisible): Promise<void> => {
      const icons = target.locator('[data-session-trailing]')
      const actions = target.getByRole('button', { name: `Session actions for ${SESSION_TITLE}` })
      const time = target.locator('[class*="time"]')
      await expect.poll(() => icons.first().isVisible()).toBe(iconsVisible)
      await expect.poll(() => time.isVisible()).toBe(timeVisible)
      await expect.poll(() => actions.isVisible()).toBe(actionsVisible)
      observations.push({
        stage,
        icons: await icons.filter({ visible: true }).evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')!)),
        time: await time.isVisible(),
        pinned: await target.getByRole('img', { name: 'Pinned', exact: true }).isVisible(),
        actions: await actions.isVisible(),
      })
    }
    await expect.poll(() => trailing.count()).toBe(2)
    expect(await trailing.evaluateAll(elements => elements.map(element => element.getAttribute('data-session-trailing'))))
      .toEqual([sessionId, sessionId])
    await page.mouse.move(0, 0)
    await observe('resting', true, false)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => page.locator('body').evaluate(element => element.hasAttribute('data-ds-dark-theme'))).toBe(true)
    await observe('dark', true, false)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => page.locator('body').evaluate(element => element.hasAttribute('data-ds-dark-theme'))).toBe(false)
    const titleWidth = await row.locator('[class*="title"]').evaluate(element => element.getBoundingClientRect().width)
    await row.hover()
    await observe('hover', false, true)
    await page.mouse.move(0, 0)
    await observe('pointer-left', true, false)
    await row.click()
    await expect.poll(() => page.locator('[data-composer-input][contenteditable="true"]')
      .evaluate(element => element === document.activeElement)).toBe(true)
    await row.click()
    await page.mouse.move(0, 0)
    expect(await row.evaluate(element => element === document.activeElement)).toBe(true)
    await observe('clicked-current-row', true, false)
    expect(await row.locator('[data-slot="sidebar.session.row.leading"]').evaluate(element => element.tagName)).toBe('SPAN')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    expect(await row.evaluate(element => element === document.activeElement)).toBe(true)
    await observe('focus', false, true)
    await page.keyboard.press('Tab')
    expect(await row.evaluate(element => element.querySelector('button') === document.activeElement)).toBe(true)
    await trigger.click()
    await observe('menu-open', false, true)
    const menu = page.getByRole('menu')
    await menu.waitFor()
    expect(await menu.getByRole('separator').count()).toBe(3)
    const exportRow = menu.getByRole('menuitem', { name: 'Export session', exact: true })
    await exportRow.locator('..').getByRole('separator').waitFor({ state: 'visible' })
    await compareOrRefreshGolden(
      SESSION_ACTION_EXPECTED,
      await captureStableAria(page, '[role="menu"]', scaffold.workspaceCwd),
      webSnapshotMode(),
    )

    await exportRow.press('Enter')
    await expect.poll(() => menu.count()).toBe(0)
    expect(await page.evaluate(() => ({
      action: document.documentElement.dataset.sessionAction,
      id: document.documentElement.dataset.sessionActionId,
      title: document.documentElement.dataset.sessionActionTitle,
    }))).toEqual({ action: 'fixture.export-session', id: sessionId, title: SESSION_TITLE })

    await page.getByRole('button', { name: 'Account menu', exact: true }).focus()
    await page.mouse.move(0, 0)
    await observe('blur', true, false)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('[data-shell-leading]').getByRole('button', { name: 'Open sidebar', exact: true }).click()
    await page.mouse.move(0, 0)
    await observe('narrow', true, false)
    const bounds = await row.evaluate((element) => {
      const title = element.querySelector('[class*="title"]')!.getBoundingClientRect()
      const icons = [...element.querySelectorAll('[data-session-trailing]')].map(icon => icon.getBoundingClientRect())
      return {
        titleRight: title.right, firstIconLeft: icons[0]!.left, lastIconRight: icons.at(-1)!.right,
        rowRight: element.getBoundingClientRect().right,
      }
    })
    expect(bounds.titleRight).toBeLessThanOrEqual(bounds.firstIconLeft)
    expect(bounds.lastIconRight).toBeLessThanOrEqual(bounds.rowRight)
    await page.setViewportSize({ width: 1680, height: 1000 })
    const touchPage = await browser.newPage({
      viewport: { width: 390, height: 844 }, locale: 'en-US', isMobile: true, hasTouch: true,
    })
    try {
      const touchConsole = watchConsole(touchPage)
      await touchPage.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await touchPage.locator('[data-shell-leading]').getByRole('button', { name: 'Open sidebar', exact: true }).click()
      const touchRow = touchPage.getByRole('treeitem').filter({ has: touchPage.getByText(SESSION_TITLE, { exact: true }) })
      const touchTrigger = touchRow.getByRole('button', { name: `Session actions for ${SESSION_TITLE}` })
      await touchTrigger.waitFor()
      expect(await touchPage.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false)
      await observe('touch', true, true, touchRow, false)
      expect(await touchRow.getByRole('button', { name: 'Archive session', exact: true }).isVisible()).toBe(false)
      expect(await touchRow.getByRole('button', { name: 'Pin session', exact: true }).isVisible()).toBe(false)
      await touchTrigger.tap()
      await touchPage.getByRole('menu').waitFor()
      await observe('touch-menu-open', true, true, touchRow, false)
      await touchPage.keyboard.press('Escape')
      await observe('touch-menu-closed', true, true, touchRow, false)
      await touchTrigger.tap()
      await touchPage.getByRole('menuitem', { name: 'Pin session', exact: true }).tap()
      await touchRow.getByRole('button', { name: 'Unpin session', exact: true }).waitFor()
      await observe('touch-pinned', true, true, touchRow, false)
      const touchBounds = await touchRow.evaluate((element) => {
        const title = element.querySelector('[class*="title"]')!.getBoundingClientRect()
        const resting = element.querySelector('[class*="rowResting"]')!.getBoundingClientRect()
        const actions = element.querySelector('[class*="rowActions"]')!.getBoundingClientRect()
        return { titleRight: title.right, restingLeft: resting.left, restingRight: resting.right,
          actionsLeft: actions.left, actionsRight: actions.right, rowRight: element.getBoundingClientRect().right }
      })
      expect(touchBounds.titleRight).toBeLessThanOrEqual(touchBounds.restingLeft)
      expect(touchBounds.restingRight).toBeLessThanOrEqual(touchBounds.actionsLeft)
      expect(touchBounds.actionsRight).toBeLessThanOrEqual(touchBounds.rowRight)
      await touchTrigger.tap()
      await touchPage.getByRole('menuitem', { name: 'Archive session', exact: true }).tap()
      await expect.poll(() => touchRow.count()).toBe(0)
      expect(scaffold.ctx.workspaceRegistry.archivedSessionIds.includes(sessionId)).toBe(true)

      await page.getByRole('button', { name: 'View options', exact: true }).click()
      await page.getByRole('menuitem', { name: 'All conversations (show archived)', exact: true }).click()
      await row.click()
      await page.getByRole('alert').filter({ hasText: 'Archived sessions cannot be opened' }).waitFor()
      await page.mouse.move(0, 0)
      expect(await row.evaluate(element => element === document.activeElement)).toBe(true)
      await observe('clicked-archived-row', true, false)
      await scaffold.ctx.workspaceRegistry.unarchiveSession(sessionId)
      await observe('touch-unarchived', true, true, touchRow, false)
      expect(touchConsole.pageErrors).toEqual([])
    } finally {
      await touchPage.close()
    }
    scaffold.ctx.loader.remove(entryId)
    await expect.poll(() => page.evaluate(
      () => document.documentElement.dataset.liveDisposals,
    )).toBe('1')
    await expect.poll(() => trailing.count()).toBe(0)
    await expect.poll(() => row.locator('[class*="title"]').evaluate(element => element.getBoundingClientRect().width))
      .toBeGreaterThan(titleWidth)
    await compareOrRefreshGolden(
      join(EXPECTED, 'session-trailing.expected.json'),
      JSON.stringify(observations, null, 2),
      webSnapshotMode(),
    )
    await row.hover()
    await trigger.click()
    await menu.waitFor()
    const remainingNames = ['Pin session', 'Rename', 'Fork session', 'Copy Session ID', 'Archive session']
    const remainingItems = menu.getByRole('menuitem')
    expect(await remainingItems.count()).toBe(remainingNames.length)
    for (const [index, name] of remainingNames.entries()) {
      expect(await remainingItems.nth(index).and(menu.getByRole('menuitem', { name, exact: true })).count()).toBe(1)
    }
    expect(await menu.getByRole('separator').count()).toBe(2)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await menu.getByRole('menuitem', { name: 'Copy Session ID', exact: true }).click()
    await expect.poll(() => menu.count()).toBe(0)
    await page.getByRole('alert').filter({ hasText: 'Session ID copied' }).waitFor()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sessionId)
    expect(console.pageErrors).toEqual([])
    await assertFixtureInventory(EXPECTED, [
      'bootstrap-rebuild.expected.md', 'enabled.expected.md', 'recovered.expected.md',
      'session-actions.expected.md', 'session-trailing.expected.json',
    ])
  } finally {
    await browser.close()
  }
}, 120_000)

it('synchronizes two pages, disposes effects and restores an offline page from the latest graph without navigation', async () => {
  const scaffold = await launchWebScaffold({
    extraInstallAnchors: [join(FIXTURE, 'package.json')],
  })
  const host = scaffold.ctx.loader.ctx.fiber.uid
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 1680, height: 1000 }, locale: ZH_BROWSER_LOCALE })
    const otherContext = await browser.newContext({ viewport: { width: 1680, height: 1000 }, locale: ZH_BROWSER_LOCALE })
    const page = await context.newPage()
    const other = await otherContext.newPage()
    const consoles = [watchConsole(page), watchConsole(other)]
    onTestFailed(() => saveFailureShot(page, 'web-e2e-client-live'))
    await openGeneralSettings(page, scaffold.authenticatedUrl)
    const otherSettings = await openGeneralSettings(other, scaffold.authenticatedUrl)
    let entryId: string | undefined
    const toggle = async () => {
      if (entryId === undefined) entryId = await scaffold.ctx.loader.create({ name: '@fixture/live-client' })
      else { scaffold.ctx.loader.remove(entryId); entryId = undefined }
    }
    let navigations = 0
    for (const target of [page, other]) target.on('framenavigated', () => { navigations++ })
    const live = (target: Page) => target.locator('[data-live-client]')
    const dataset = (target: Page) => target.evaluate(() => ({
      liveMounts: document.documentElement.dataset.liveMounts,
      liveDisposals: document.documentElement.dataset.liveDisposals,
      liveHits: document.documentElement.dataset.liveHits,
    }))
    const ping = (target: Page) => target.evaluate(() => { window.dispatchEvent(new Event('dsh-fixture-ping')) })
    expect(await live(page).count()).toBe(0)
    expect(scaffold.ctx.clientModules.graph().entries.some(row => row.id === '@fixture/live-client')).toBe(false)

    await toggle()
    for (const target of [page, other]) {
      await live(target).waitFor()
      expect(await live(target).evaluate(el => getComputedStyle(el).color)).toBe('rgb(12, 34, 56)')
      await ping(target)
      expect((await dataset(target)).liveHits).toBe('1')
    }
    await compareOrRefreshGolden(join(EXPECTED, 'enabled.expected.md'), await captureStableAria(page, '[data-live-client]', scaffold.workspaceCwd), webSnapshotMode())

    // Keep a page-local search open across removal, reinstallation and reconnection.
    await otherSettings.getByRole('button', { name: '编辑快捷键' }).click()
    const draft = other.getByRole('searchbox', { name: '搜索快捷键' })
    await draft.fill('unfinished-filter')
    await toggle()
    for (const target of [page, other]) {
      await expect.poll(() => live(target).count()).toBe(0)
      await expect.poll(async () => (await dataset(target)).liveDisposals).toBe('1')
      await ping(target)
      expect((await dataset(target)).liveHits).toBe('1')
      expect(await target.locator('style[data-plugin="@fixture/live-client"]').count()).toBe(0)
    }
    expect(await draft.inputValue()).toBe('unfinished-filter')
    await toggle()
    for (const target of [page, other]) {
      await live(target).waitFor()
      expect(await live(target).count()).toBe(1)
      expect((await dataset(target)).liveMounts).toBe('2')
      expect(await target.locator('style[data-plugin="@fixture/live-client"]').count()).toBe(1)
    }

    const disconnected = other.waitForEvent('requestfailed', request => request.url().includes('/plugins/events'))
    await otherContext.setOffline(true)
    // Chromium offline emulation leaves established SSE sockets open. Cycling this
    // fixture's transport plugin closes them without replacing the Host or profile.
    const transport = [...scaffold.ctx.loader.entries()].find(entry => entry.options.name === '@deepseek-ai/dsh-client-hmr')!.fiber!
    const reconnected = page.waitForResponse(response => response.url().includes('/plugins/events') && response.status() === 200)
    await transport.restart()
    await disconnected
    await reconnected
    await toggle()
    await expect.poll(() => live(page).count()).toBe(0)
    expect(await live(other).count()).toBe(1)
    await otherContext.setOffline(false)
    await expect.poll(() => live(other).count(), { timeout: 20_000 }).toBe(0)
    expect(await draft.inputValue()).toBe('unfinished-filter')
    expect(navigations).toBe(0)
    expect(scaffold.ctx.loader.ctx.fiber.uid).toBe(host)
    for (const console of consoles) expect(console.pageErrors).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
}, 90_000)

it('keeps a failed client download local and retries without changing Host enablement', async () => {
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [join(FIXTURE, 'package.json')] })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    onTestFailed(() => saveFailureShot(page, 'web-e2e-client-live-retry'))
    await openGeneralSettings(page, scaffold.authenticatedUrl)
    const other = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    await openGeneralSettings(other, scaffold.authenticatedUrl)
    const bundle = (url: URL) => url.pathname.startsWith('/plugins/') && url.search.includes('@fixture/live-client/client.js')
    await page.route(bundle, route => route.abort())
    const entryId = await scaffold.ctx.loader.create({ name: '@fixture/live-client' })
    const failure = page.locator('[data-client-sync-failure]')
    await failure.waitFor()
    await other.locator('[data-live-client]').waitFor()
    expect(await other.locator('[data-client-sync-failure]').count()).toBe(0)
    expect(scaffold.ctx.loader.resolve(entryId).fiber?.state).toBe(2)
    expect(await page.locator('[data-live-client]').count()).toBe(0)
    expect(scaffold.ctx.clientModules.graph().entries.some(row => row.id === '@fixture/live-client')).toBe(true)
    await page.unroute(bundle)
    const requested = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    await page.route(bundle, async (route) => {
      requested.resolve(undefined)
      await release.promise
      await route.continue()
    })
    const retry = failure.getByRole('button', { name: '重试本页面同步' })
    try {
      await retry.focus()
      await retry.press('Enter')
      await requested.promise
      expect(await retry.getAttribute('aria-busy')).toBe('true')
      expect(await retry.evaluate(button => document.activeElement === button)).toBe(true)
      expect(await failure.getByRole('alert').isVisible()).toBe(true)
    } finally {
      release.resolve(undefined)
    }
    await page.locator('[data-live-client]').waitFor()
    await expect.poll(() => failure.count()).toBe(0)
    expect(scaffold.ctx.loader.resolve(entryId).fiber?.state).toBe(2)
  } finally {
    await browser.close()
    await scaffold.close()
  }
}, 90_000)

it('switches a running page back to a legacy package and continues watching its entry', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'dsh-client-rollback-'))
  onTestFinished(() => rm(fixture, { recursive: true, force: true }))
  await cp(FIXTURE, fixture, { recursive: true })
  const file = join(fixture, 'client.js')
  const original = await readFile(file, 'utf8')
  const publication = file + '.publication.json'
  const build = (label: string) => original.replace('Live plugin enabled', label)
  await writeFile(publication, JSON.stringify({ entry: build('Published package'), chunks: {} }))
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [join(fixture, 'package.json')] })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  try {
    const page = await newEnglishPage(browser)
    await page.goto(scaffold.authenticatedUrl)
    await scaffold.ctx.loader.create({ name: '@fixture/live-client' })
    const active = page.locator('[data-live-client]')
    await active.and(page.getByText('Published package', { exact: true })).waitFor({ timeout: 10_000 })
    const document = await page.evaluateHandle(() => window.document)

    await writeFile(file + '.tmp', build('Restored legacy package'))
    await rename(file + '.tmp', file)
    await rm(publication)
    await active.and(page.getByText('Restored legacy package', { exact: true })).waitFor({ timeout: 10_000 })
    await writeFile(file, build('Rebuilt legacy package'))
    await active.and(page.getByText('Rebuilt legacy package', { exact: true })).waitFor({ timeout: 10_000 })
    expect(await document.evaluate(previous => previous === window.document)).toBe(true)
  } finally {
    await browser.close()
  }
})

it('recovers an uncreated client entry with rebuilt factory code without navigation', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'dsh-client-rebuild-'))
  // Finished hooks unwind in reverse order, so the Host closes before its fixture is removed.
  onTestFinished(() => rm(fixture, { recursive: true, force: true }))
  await cp(FIXTURE, fixture, { recursive: true })
  const file = join(fixture, 'client.js')
  const source = await readFile(file, 'utf8')
  const broken = source.replace("const React = require('react')", "throw new Error('fixture r0 factory failed')")
  expect(broken).not.toBe(source)
  await writeFile(file, broken)
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [join(fixture, 'package.json')] })
  onTestFinished(() => scaffold.close())
  const host = scaffold.ctx.loader.ctx.fiber.uid
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    onTestFailed(() => saveFailureShot(page, 'web-e2e-client-factory-rebuild'))
    const settings = await openGeneralSettings(page, scaffold.authenticatedUrl)
    await settings.getByRole('button', { name: '更多字体设置' }).click()
    const draft = settings.getByRole('textbox', { name: '正文字体', exact: true })
    await draft.fill('monospace')
    let navigations = 0
    page.on('framenavigated', () => { navigations++ })
    const entryId = await scaffold.ctx.loader.create({ name: '@fixture/live-client' })
    const failure = page.locator('[data-client-sync-failure]')
    await failure.getByText(/fixture r0 factory failed/).waitFor()
    const rebuilt = source.replace('动态插件已启用', '动态插件 r1 已启用').replace('Live plugin enabled', 'Live plugin r1 enabled')
    await writeFile(file, rebuilt)
    scaffold.ctx.clientModules.rebuilt('@fixture/live-client')
    await page.getByText('动态插件 r1 已启用', { exact: true }).waitFor()
    await expect.poll(() => failure.count()).toBe(0)
    await compareOrRefreshGolden(join(EXPECTED, 'recovered.expected.md'), await captureStableAria(page, '[data-live-client]', scaffold.workspaceCwd), webSnapshotMode())
    expect(await draft.inputValue()).toBe('monospace')
    expect(await page.locator('style[data-plugin="@fixture/live-client"]').count()).toBe(1)
    expect(await page.evaluate(() => document.documentElement.dataset.liveMounts)).toBe('1')
    expect(scaffold.ctx.loader.resolve(entryId).fiber?.state).toBe(2)
    expect(scaffold.ctx.loader.ctx.fiber.uid).toBe(host)
    expect(navigations).toBe(0)
  } finally {
    await browser.close()
  }
})

async function serveRebuildFrames(
  page: Page, steps: { id: string; revision: string; send: PromiseWithResolvers<undefined> }[],
): Promise<void> {
  // Each SSE reconnect carries the next controlled rebuild, without changing shared bundle files.
  let next = 0
  await page.route(url => url.pathname.endsWith('/plugins/events'), async (route) => {
    const step = steps[next++]!
    await step.send.promise
    const frame = { type: 'rebuilt', id: step.id, rev: step.revision }
    await route.fulfill({ contentType: 'text/event-stream',
      body: `retry: ${next === steps.length ? '60000' : '20'}\ndata: ${JSON.stringify(frame)}\n\n` })
  }, { times: steps.length })
}

it('remounts a usable workspace in the same document after a renderer rebuild', async () => {
  const scaffold = await launchWebScaffold()
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    const renderer = '@deepseek-ai/dsh-client-ui-renderer'
    const layout = '@deepseek-ai/dsh-client-ui-layout'
    const session = '@deepseek-ai/dsh-client-ui-session'
    const theme = '@deepseek-ai/dsh-client-ui-theme'
    const rebuild = (id: string, revision: string) => {
      const current = scaffold.ctx.clientModules.graph().entries.find(entry => entry.id === id)!
      return { id, current, revision, send: Promise.withResolvers<undefined>() }
    }
    const finishSessionActivation = Promise.withResolvers<undefined>()
    await page.exposeFunction('waitForSessionActivation', () => finishSessionActivation.promise)
    const disposing = Promise.withResolvers<undefined>()
    const finishDisposal = Promise.withResolvers<undefined>()
    await page.exposeFunction('holdThemeDisposal', () => { disposing.resolve(undefined); return finishDisposal.promise })
    const missingTheme = rebuild(theme, 'broken-theme')
    const missingSession = rebuild(session, 'broken-session')
    const missingRenderer = rebuild(renderer, 'broken-renderer')
    const ordinary = rebuild(renderer, 'renderer-v2')
    const broken = rebuild(layout, 'broken-layout')
    const waiting = rebuild(renderer, 'renderer-v3')
    const repaired = rebuild(layout, 'repaired-layout')
    const steps = [missingSession, missingTheme, ordinary, broken, waiting, repaired, missingRenderer]
    await serveRebuildFrames(page, steps)
    for (const step of steps) {
      await page.route(url => url.searchParams.get('rev') === step.revision, async (route) => {
        if (step === broken) {
          const body = `window.__ModuleLoader__.load({ id: ${JSON.stringify(step.id)}, factory: () => ({
            apply() { throw new Error('fixture failed to activate') }
          }) })`
          await route.fulfill({ contentType: 'application/javascript', body })
        } else if (step === missingSession || step === missingRenderer || step === missingTheme) {
          const response = await route.fetch({ url: route.request().url().replace(step.revision, step.current.rev) })
          // The same bundle always arrives. Only its first activation in this document fails.
          const source = await response.text()
          const body = `{
            const loader = window.__ModuleLoader__
            const load = loader.load
            loader.load = row => load.call(loader, { ...row, factory(require) {
              const plugin = row.factory(require)
              return { ...plugin, apply(...args) {
                const failed = window.fixtureFailedActivation ??= new Set()
                if (!failed.has(row.id)) {
                  failed.add(row.id)
                  const error = new Error('fixture failed to activate ' + row.id)
                  if (row.id === ${JSON.stringify(session)}) {
                    return window.waitForSessionActivation().then(() => { throw error })
                  }
                  throw error
                }
                if (row.id === ${JSON.stringify(theme)}) {
                  args[0].effect(() => () => window.holdThemeDisposal())
                }
                return plugin.apply(...args)
              } }
            } })
            try { ${source}
 } finally { loader.load = load }
          }`
          await route.fulfill({ response, body })
        } else {
          await route.continue({ url: route.request().url().replace(step.revision, step.current.rev) })
        }
      })
    }
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'domcontentloaded' })
    const account = page.getByRole('button', { name: '账号菜单', exact: true })
    await account.waitFor()
    const recovery = page.getByRole('alert').filter({ hasText: '工作区未能加载' })
    const retry = page.getByRole('button', { name: '重试本页面同步', exact: true })
    let navigations = 0
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations++ })
    missingSession.send.resolve(undefined)
    try {
      await page.getByRole('progressbar', { name: '正在加载工作区…', exact: true }).waitFor()
      expect(await retry.count()).toBe(0)
    } finally {
      finishSessionActivation.resolve(undefined)
    }
    await recovery.filter({ hasText: session }).waitFor()
    await retry.click()
    await account.waitFor()
    missingTheme.send.resolve(undefined)
    await recovery.filter({ hasText: theme }).waitFor({ timeout: 5_000 })
    await retry.click()
    const original = await account.elementHandle()
    ordinary.send.resolve(undefined)
    try {
      await disposing.promise
      await expect.poll(() => original!.evaluate(button => button.isConnected)).toBe(false)
      await page.getByRole('progressbar', { name: '正在加载工作区…', exact: true }).waitFor({ timeout: 5_000 })
      expect(await retry.count()).toBe(0)
    } finally {
      finishDisposal.resolve(undefined)
    }
    await account.waitFor()
    broken.send.resolve(undefined)
    await account.waitFor({ state: 'detached' })
    await recovery.waitFor()
    // The full retry also diagnoses plugins waiting for layout. Keep the same
    // failure until another rebuilt frame repairs layout and those plugins activate.
    await retry.click()
    await retry.waitFor()
    await expect.poll(() => retry.getAttribute('aria-busy')).toBe('false')
    const previousProgress = await page.locator('progress[data-slot=root]').elementHandle()
    waiting.send.resolve(undefined)
    await expect.poll(() => previousProgress!.evaluate(node => node.isConnected)).toBe(false)
    await recovery.waitFor()
    repaired.send.resolve(undefined)
    await openSettings(page, 'zh')
    const settings = page.getByRole('dialog', { name: '设置' })
    await settings.getByRole('button', { name: '通用设置', exact: true }).click()
    expect(await settings.locator('[data-client-sync-failure]').count()).toBe(0)
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    missingRenderer.send.resolve(undefined)
    await recovery.filter({ hasText: renderer }).waitFor()
    await retry.click()
    await openSettings(page, 'zh')
    await page.getByRole('dialog', { name: '设置' }).waitFor()
    expect(navigations).toBe(0)
  } finally {
    await browser.close()
  }
})

it('keeps keyboard retry available across render, assembly and activation failures until a healthy layout commits', async () => {
  const scaffold = await launchWebScaffold()
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    const layout = '@deepseek-ai/dsh-client-ui-layout'
    const original = scaffold.ctx.clientModules.graph().entries.find(entry => entry.id === layout)!
    const steps = ['render-failure', 'second-render-failure', 'bad-assembly', 'missing-provider', 'restored-layout'].map(revision =>
      ({ id: layout, revision, send: Promise.withResolvers<undefined>() }))
    await serveRebuildFrames(page, steps)
    for (const step of steps) {
      await page.route(url => url.searchParams.get('rev') === step.revision, async (route) => {
        if (step.revision === 'restored-layout') {
          await route.continue({ url: route.request().url().replace(step.revision, original.rev) })
          return
        }
        if (step.revision === 'bad-assembly' || step.revision === 'missing-provider') {
          const plugin = step.revision === 'bad-assembly'
            ? `{ inject: ['slots'], apply(ctx) {
                 ctx.slots.provideRoot({hooks: {fixtureSource: undefined}})
                 ctx.slots.register({name: 'root'}, () => null)
               } }`
            : '{ inject: [\'fixtureMissingService\'], apply() {} }'
          await route.fulfill({ contentType: 'application/javascript',
            body: `window.__ModuleLoader__.load({id: ${JSON.stringify(layout)}, factory: () => (${plugin})})` })
          return
        }
        const body = `window.__ModuleLoader__.load({id: ${JSON.stringify(layout)}, factory: require => ({
          inject: ['slots'], apply(ctx) {
            ctx.slots.register({name: 'root'}, () => {
              const state = document.documentElement.dataset
              state.renderAttempts = String(Number(state.renderAttempts || 0) + 1)
              if (!state.renderAllowed) throw new Error('fixture root render failed')
              return require('react').createElement('button', null, 'Recovered workspace')
            })
          }
        })})`
        await route.fulfill({ contentType: 'application/javascript', body })
      })
    }
    await page.goto(scaffold.authenticatedUrl)
    const account = page.getByRole('button', { name: '账号菜单', exact: true })
    await account.waitFor()
    let navigations = 0
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations++ })
    const error = page.getByRole('alert').filter({ hasText: 'fixture root render failed' })
    const retry = page.getByRole('button', { name: '重试本页面同步' })
    steps[0]!.send.resolve(undefined)
    await error.waitFor()
    const attempts = () => page.evaluate(() => Number(document.documentElement.dataset.renderAttempts))
    const first = await attempts()
    await retry.focus()
    await retry.press('Enter')
    await expect.poll(attempts).toBeGreaterThan(first)
    await error.waitFor()
    expect(await retry.evaluate(button => button === document.activeElement)).toBe(true)
    await page.evaluate(() => { document.documentElement.dataset.renderAllowed = '1' })
    await retry.click()
    await page.getByRole('button', { name: 'Recovered workspace' }).waitFor()
    await page.evaluate(() => { delete document.documentElement.dataset.renderAllowed })
    steps[1]!.send.resolve(undefined)
    await error.waitFor()
    steps[2]!.send.resolve(undefined)
    const assemblyError = page.getByRole('alert').filter({ hasText: "strict standard hook 'fixtureSource' has no source" })
    await assemblyError.waitFor()
    await retry.press('Enter')
    await assemblyError.waitFor()
    steps[3]!.send.resolve(undefined)
    await page.getByRole('alert').filter({ hasText: 'fixtureMissingService' }).waitFor()
    await retry.click()
    await expect.poll(() => retry.getAttribute('aria-busy')).toBe('false')
    steps[4]!.send.resolve(undefined)
    await account.waitFor()
    expect(await error.count()).toBe(0)
    expect(navigations).toBe(0)
  } finally {
    await browser.close()
  }
})

it('keeps lazy imports on the running layout until its replacement is ready', async () => {
  const scaffold = await launchWebScaffold()
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  const finish = Promise.withResolvers<undefined>()
  const staleChunk = Promise.withResolvers<undefined>()
  const releaseStaleChunk = Promise.withResolvers<undefined>()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    const id = '@deepseek-ai/dsh-client-ui-layout'
    const steps = ['first-layout', 'next-layout'].map(revision =>
      ({ id, revision, send: Promise.withResolvers<undefined>() }))
    const downloading = Promise.withResolvers<undefined>()
    await serveRebuildFrames(page, steps)
    for (const step of steps) {
      await page.route(url => url.searchParams.get('rev') === step.revision, async (route) => {
        const file = new URL(route.request().url()).pathname.split('/').at(-1)
        if (file === 'client.panel.js' || file === 'client.slow.js') {
          if (file === 'client.slow.js' && step === steps[0]) {
            staleChunk.resolve(undefined)
            await releaseStaleChunk.promise
          }
          await route.fulfill({ contentType: 'application/javascript',
            body: `window.__ModuleLoader__.load({id: "${id}", chunk: '${file}',
              factory: () => ({label: 'panel for ${step.revision}'})});
              document.documentElement.dataset.lastChunk = '${step.revision}/${file}'` })
          return
        }
        if (step === steps[1]) {
          downloading.resolve(undefined)
          await finish.promise
        }
        await route.fulfill({ contentType: 'application/javascript',
          body: `window.__ModuleLoader__.load({id: "${id}", factory: require => ({
            inject: ['slots'], apply(ctx) {
              const React = require('react')
              ctx.slots.register({name: 'root'}, () => {
                const [label, setLabel] = React.useState('open ${step.revision}')
                const load = async file => setLabel((await require.async(file)).label)
                return React.createElement('div', null,
                  React.createElement('button', {onClick: () => load('./client.panel.js')}, label),
                  React.createElement('button', {onClick: () => load('./client.slow.js')}, 'slow chunk'))
              })
            }
          })})` })
      })
    }
    await page.goto(scaffold.authenticatedUrl)
    await page.getByRole('button', { name: '账号菜单', exact: true }).waitFor()
    steps[0]!.send.resolve(undefined)
    const open = page.getByRole('button', { name: 'open first-layout' })
    await open.waitFor()
    steps[1]!.send.resolve(undefined)
    await downloading.promise
    await open.click()
    await page.getByRole('button', { name: 'panel for first-layout' }).waitFor()
    await page.getByRole('button', { name: 'slow chunk' }).click()
    await staleChunk.promise
    finish.resolve(undefined)
    await page.getByRole('button', { name: 'open next-layout' }).waitFor()
    await page.getByRole('button', { name: 'slow chunk' }).click()
    await page.getByRole('button', { name: 'panel for next-layout' }).waitFor()
    releaseStaleChunk.resolve(undefined)
    await page.waitForFunction(() => document.documentElement.dataset.lastChunk === 'first-layout/client.slow.js')
    await page.getByRole('button', { name: 'panel for next-layout' }).click()
    await page.getByRole('button', { name: 'panel for next-layout' }).waitFor()
  } finally {
    finish.resolve(undefined)
    releaseStaleChunk.resolve(undefined)
    await browser.close()
  }
})

it.each(['live', 'deferred', 'reconnect', 'late-connect', 'publication'] as const)('opens the shipped terminal for the first time after a %s rebuild', async (mode) => {
  const fixture = await mkdtemp(join(tmpdir(), 'dsh-terminal-rebuild-'))
  onTestFinished(() => rm(fixture, { recursive: true, force: true }))
  const pkg = fileURLToPath(new URL('../../../packages/client/ui-sidebar-terminal/', import.meta.url))
  await mkdir(join(fixture, 'lib'))
  for (const file of ['package.json', 'lib/index.js', 'lib/client.js', 'lib/client.terminal.js']) {
    await cp(join(pkg, file), join(fixture, file))
  }
  const publication = join(fixture, 'lib/client.js.publication.json')
  const nextMarker = 'window.__terminalGenerationTwo = true'
  const terminalChunk = join(fixture, 'lib/client.terminal.js')
  if (mode === 'publication') {
    await cp(join(pkg, 'lib/client.js.publication.json'), publication)
    // A new build started before this Host or its first document existed.
    await appendFile(terminalChunk, '\n' + nextMarker + '\n')
  }
  const overlay = join(fixture, 'terminal.patch.yml')
  await writeFile(overlay, `- id: client-hmr
  config:
    reloadOpenPagesOnRebuild: ${mode === 'live'}
- id: ui-sidebar-terminal
  disabled: true
- insert:
    - id: private-terminal
      name: '${pathToFileURL(join(fixture, 'lib/index.js')).href}'
`)
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [join(FIXTURE, 'package.json')], extraOverlayPath: [
    fileURLToPath(new URL('./fixtures/sidebar-terminal.patch.yml', import.meta.url)), overlay,
  ] })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  const resume = Promise.withResolvers<undefined>()
  const firstStream = Promise.withResolvers<undefined>()
  try {
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1680, height: 1000 } })
    const id = '@deepseek-ai/dsh-client-ui-sidebar-terminal'
    const main = join(fixture, 'lib/client.js')
    expect(await realpath(scaffold.ctx.clientModules.clientPath(id)!)).toBe(await realpath(main))
    const old = scaffold.ctx.clientModules.graph().entries.find(row => row.id === id)!.rev
    const chunkUrls: string[] = []
    page.on('request', (req) => { if (req.url().includes('/client.terminal.js?')) chunkUrls.push(req.url()) })
    if (mode === 'late-connect') {
      await page.route(url => url.pathname.endsWith('/plugins/events'), async (route) => {
        if (route.request().method() === 'GET') await firstStream.promise
        await route.continue()
      })
    }
    const initialConfirmation = mode === 'publication'
      ? page.waitForResponse(r => r.url().includes('&applied=') && r.status() === 204) : undefined
    await page.goto(scaffold.authenticatedUrl)
    await initialConfirmation
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    const expand = page.locator('[data-sidebar-right-expand]')
    if (await expand.isVisible()) await expand.click()
    const guide = page.locator('[data-sidebar-right-guide-entry="terminal"]')
    if (!await guide.isVisible()) await page.locator('[data-dockkit-add-tab]').click()
    const open = guide.getByRole('button', { name: /^New terminal/u })
    await open.waitFor()
    expect(chunkUrls).toEqual([])
    const candidate = (url: URL) => url.search.includes(id + '/client.js&rev=') && url.searchParams.get('rev') !== old
    const other = mode === 'reconnect' ? await browser.newPage({ locale: ZH_BROWSER_LOCALE }) : undefined
    const closing = other && await browser.newPage()
    if (closing) {
      await closing.route(candidate, route => route.abort())
      const connected = closing.waitForResponse(r => r.url().includes('&applied=') && r.status() === 204)
      await closing.goto(scaffold.authenticatedUrl)
      await connected
    }
    if (other) {
      await other.route(candidate, route => route.abort())
      const confirmed = other.waitForResponse(r => r.url().includes('&applied=') && r.status() === 204)
      await openGeneralSettings(other, scaffold.authenticatedUrl)
      await confirmed
    }
    await page.route(candidate, async (route) => { await resume.promise; await route.continue() })
    const downloading = page.waitForRequest(req => candidate(new URL(req.url())))
    if (mode !== 'publication') await appendFile(terminalChunk, '\n' + nextMarker + '\n')
    await appendFile(main, '\n// terminal generation two\n')
    if (mode === 'publication') {
      expect(scaffold.ctx.clientModules.rebuilt(id)).toBe(old)
      await writeFile(publication + '.tmp', JSON.stringify({
        entry: await readFile(main, 'utf8'), chunks: { 'client.terminal.js': await readFile(terminalChunk, 'utf8') },
      }))
      await rename(publication + '.tmp', publication)
    }
    expect(scaffold.ctx.clientModules.rebuilt(id)).not.toBe(old)
    if (mode !== 'live') {
      await appendFile(main, '\n// third generation\n')
      scaffold.ctx.clientModules.rebuilt(id)
      // A plugin change advertises the new graph while the old terminal is still running.
      await scaffold.ctx.loader.create({ name: '@fixture/live-client' })
    }
    firstStream.resolve(undefined)
    await downloading
    if (mode === 'reconnect') {
      // Restart just the event stream transport; the document and its paused download stay alive.
      const transport = [...scaffold.ctx.loader.entries()].find(entry => entry.options.name === '@deepseek-ai/dsh-client-hmr')!.fiber!
      const reconnected = page.waitForResponse(response => response.url().includes('/plugins/events') && response.status() === 200)
      await transport.restart()
      await reconnected
    }
    const cold = page.waitForResponse(r => r.url().includes('/client.terminal.js?'))
    await open.click()
    const response = await cold
    expect(new URL(response.url()).searchParams.get('rev')).toBe(old)
    expect(response.status()).toBe(200)
    const executable = await response.text()
    expect(executable).not.toContain(nextMarker)
    // Custom transports can evaluate this exact Host response without a document or script URL.
    const registered: string[] = []
    runInNewContext(executable, { window: { __ModuleLoader__: {
      load: (registration: { revision: string }) => registered.push(registration.revision),
    } } })
    expect(registered).toEqual([old])
    await page.locator('.xterm-helper-textarea:visible').click()
    await page.keyboard.insertText("printf 'HMR_%s\\n' OK")
    await page.keyboard.press('Enter')
    await expect.poll(() => page.locator('.xterm-rows:visible').innerText()).toContain('HMR_OK')
    let confirmations = 0
    if (mode === 'publication') {
      expect(await page.evaluate(() => '__terminalGenerationTwo' in window)).toBe(false)
      await page.route(url => url.searchParams.has('applied'), async (route) => {
        if (++confirmations === 1) await route.fulfill({ status: 503 })
        else await route.continue()
      })
    }
    const applied = mode === 'publication'
      ? page.waitForResponse(r => r.url().includes('&applied=') && r.status() === 204) : undefined
    const received = page.waitForResponse(r => candidate(new URL(r.url())))
    const confirmed = other && page.waitForResponse(r => r.url().includes('&applied=') && r.status() === 204)
    resume.resolve(undefined)
    expect((await received).status()).toBe(200)
    if (applied) {
      await applied
      expect(confirmations).toBe(2)
      expect((await page.request.get(response.url())).status()).toBe(404)
    }
    if (other) {
      await confirmed
      const retry = other.getByRole('button', { name: '重试本页面同步' })
      await retry.waitFor()
      const oldStatus = async () => (await page.request.get(response.url())).status()
      expect(await oldStatus()).toBe(200)
      await other.unroute(candidate)
      const recovered = other.waitForResponse(r => r.url().includes('&applied=') && r.status() === 204)
      await retry.click()
      await recovered
      expect(await oldStatus()).toBe(200)
      await closing!.goto('about:blank')
      await expect.poll(oldStatus, { timeout: 5000 }).toBe(404)
    }
  } finally {
    firstStream.resolve(undefined)
    resume.resolve(undefined)
    await browser.close()
  }
})

it.each([
  { failure: 'invalidProviderSource', apply: 'ctx.slots.provideRoot({hooks: {invalidProviderSource: undefined}})' },
  { failure: 'no hookContext', apply: `
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'fixture', children: {
        'fixture.child': {kind: 'single', scope: 'root', inject: {hooks: {value: () => () => null}}}
      }
    }, ({renderSlot}) => renderSlot('fixture.child', {})))
    ctx.slots.inject('fixture.child', () => ctx.slots.register({name: 'fixture.child'}, () => null))
  ` },
])('restores the same layout after repairing a plugin that caused $failure', async ({ failure, apply }) => {
  const scaffold = await launchWebScaffold()
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'en-US' })
    const id = '@deepseek-ai/dsh-client-ui-sidebar-terminal'
    const good = scaffold.ctx.clientModules.graph().entries.find(row => row.id === id)!.rev
    const steps = ['broken-root-source', good].map(revision => ({ id, revision, send: Promise.withResolvers<undefined>() }))
    await serveRebuildFrames(page, steps)
    await page.route(url => url.searchParams.get('rev') === steps[0]!.revision, route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.__ModuleLoader__.load({id: "${id}", factory: () => ({
        inject: ['slots'], apply(ctx) { ${apply} }
      })})`,
    }))
    await page.goto(scaffold.authenticatedUrl)
    const account = page.getByRole('button', { name: 'Account menu' })
    await account.waitFor()
    steps[0]!.send.resolve(undefined)
    await page.getByRole('alert').filter({ hasText: failure }).waitFor()
    steps[1]!.send.resolve(undefined)
    await account.waitFor()
    expect(await page.getByRole('button', { name: 'Retry page sync' }).count()).toBe(0)
  } finally {
    await browser.close()
  }
})

it('shows a downstream activation failure and withdraws a download error when the running revision is restored', async () => {
  const scaffold = await launchWebScaffold()
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    const layout = '@deepseek-ai/dsh-client-ui-layout'
    const theme = '@deepseek-ai/dsh-client-ui-theme'
    const themeRev = scaffold.ctx.clientModules.graph().entries.find(entry => entry.id === theme)!.rev
    const layoutRev = scaffold.ctx.clientModules.graph().entries.find(entry => entry.id === layout)!.rev
    const frame = (id: string, revision: string) => ({ id, revision, send: Promise.withResolvers<undefined>() })
    const fixture = frame(layout, 'dependent-layout')
    const provider = frame(theme, 'updated-theme')
    const restoreLayout = frame(layout, layoutRev)
    const unavailable = frame(theme, 'unavailable-theme')
    const rollback = frame(theme, provider.revision)
    await serveRebuildFrames(page, [fixture, provider, restoreLayout, unavailable, rollback])
    await page.route(url => url.searchParams.get('rev') === fixture.revision, route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.__ModuleLoader__.load({id: ${JSON.stringify(layout)}, factory: require => {
        let activations = 0
        return {inject: ['theme', 'slots'], apply(ctx) {
          if (++activations === 2) throw new Error('dependent layout failed to reactivate')
          ctx.slots.register({name: 'root'}, () => require('react').createElement('button', null, 'Fixture layout'))
        }}
      }})`,
    }))
    await page.route(url => url.searchParams.get('rev') === provider.revision, route =>
      route.continue({ url: route.request().url().replace(provider.revision, themeRev) }))
    await page.route(url => url.searchParams.get('rev') === unavailable.revision, route => route.abort())
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: '账号菜单', exact: true }).waitFor()
    const workspace = page.getByRole('button', { name: 'Fixture layout' })
    fixture.send.resolve(undefined)
    await workspace.waitFor()
    provider.send.resolve(undefined)
    await page.getByRole('alert').filter({ hasText: 'dependent layout failed to reactivate' }).waitFor()
    await page.getByRole('button', { name: '重试本页面同步' }).click()
    await workspace.waitFor()
    restoreLayout.send.resolve(undefined)
    await openSettings(page, 'zh')
    const settings = page.getByRole('dialog', { name: '设置' })
    await settings.getByRole('button', { name: '通用设置', exact: true }).click()
    unavailable.send.resolve(undefined)
    const failure = settings.locator('[data-client-sync-failure]')
    await failure.getByRole('listitem').filter({ hasText: theme }).waitFor()
    rollback.send.resolve(undefined)
    await failure.waitFor({ state: 'detached' })
    expect(await settings.isVisible()).toBe(true)
  } finally {
    await browser.close()
  }
})

it('reports bootstrap rebuilds without remounting the settings page or navigating', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'dsh-bootstrap-rebuild-'))
  onTestFinished(() => rm(fixture, { recursive: true, force: true }))
  const pkg = fileURLToPath(new URL('../../../packages/client/modules/', import.meta.url))
  await mkdir(join(fixture, 'lib'))
  for (const file of ['package.json', 'lib/client.js', 'lib/client.js.publication.json']) {
    await cp(join(pkg, file), join(fixture, file))
  }
  const hostEntry = join(fixture, 'lib/index.js')
  await writeFile(hostEntry, `export { default } from ${JSON.stringify(pathToFileURL(join(pkg, 'lib/index.js')).href)}`)
  const overlay = join(fixture, 'modules.patch.yml')
  await writeFile(overlay, JSON.stringify([{ id: 'modules', disabled: true }, { insert: [
    { id: 'fixture-modules', name: pathToFileURL(hostEntry).href },
  ] }]))
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [join(FIXTURE, 'package.json')], extraOverlayPath: overlay })
  onTestFinished(() => scaffold.close())
  const host = scaffold.ctx.loader.ctx.fiber.uid
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    const console = watchConsole(page)
    onTestFailed(() => saveFailureShot(page, 'web-e2e-client-bootstrap-rebuild'))
    const settings = await openGeneralSettings(page, scaffold.authenticatedUrl)
    await settings.getByRole('button', { name: '更多字体设置' }).click()
    const draft = settings.getByRole('textbox', { name: '正文字体', exact: true })
    await draft.fill('monospace')
    // Clicking Retry commits the focused font field on blur. Its untouched sibling
    // must keep the same DOM node across both the rebuild and the retry.
    const originalInput = await settings.getByRole('textbox', { name: '代码字体', exact: true }).elementHandle()
    let navigations = 0
    page.on('framenavigated', () => { navigations++ })
    // Give the retry a second, recoverable entry. Its real UI must appear even though
    // the bootstrap error has identical text before and after the synchronization.
    const bundle = (url: URL) => url.pathname.startsWith('/plugins/') && url.search.includes('@fixture/live-client/client.js')
    await page.route(bundle, route => route.abort())
    await scaffold.ctx.loader.create({ name: '@fixture/live-client' })
    const failure = page.locator('[data-client-sync-failure]')
    await failure.getByRole('listitem').filter({ hasText: '@fixture/live-client' }).waitFor()
    const publication = join(fixture, 'lib/client.js.publication.json')
    const entry = await readFile(join(fixture, 'lib/client.js'), 'utf8')
    await writeFile(publication + '.tmp', JSON.stringify({ entry: entry + '\n// rebuilt bootstrap', chunks: {} }))
    await rename(publication + '.tmp', publication)
    scaffold.ctx.clientModules.rebuilt('@deepseek-ai/dsh-client-modules')
    await failure.getByText(/replacing bootstrap module .* requires a page reload/).waitFor()
    expect(await draft.inputValue()).toBe('monospace')
    expect(await page.locator('[data-live-client]').count()).toBe(0)
    await page.unroute(bundle)
    await failure.getByRole('button', { name: '重试本页面同步' }).click()
    await page.locator('[data-live-client]').waitFor({ timeout: 5_000 })
    await expect.poll(() => failure.getByRole('listitem').count()).toBe(1)
    await failure.getByText(/replacing bootstrap module .* requires a page reload/).waitFor()
    await compareOrRefreshGolden(join(EXPECTED, 'bootstrap-rebuild.expected.md'), await captureStableAria(page, '[data-client-sync-failure]', scaffold.workspaceCwd), webSnapshotMode())
    expect(await originalInput!.evaluate(input => input.isConnected)).toBe(true)
    expect(await draft.inputValue()).toBe('monospace')
    expect(scaffold.ctx.loader.ctx.fiber.uid).toBe(host)
    expect(navigations).toBe(0)
    expect(console.pageErrors).toEqual([])
  } finally {
    await browser.close()
  }
})

it('removes the client UI and resources while Host cleanup is still pending', async () => {
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [join(FIXTURE, 'package.json')] })
  let release!: () => void
  const cleanup = new Promise<void>((resolve) => { release = resolve })
  onTestFinished(async () => { release(); await scaffold.close() })
  const host = scaffold.ctx.loader.ctx.fiber.uid
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    await openGeneralSettings(page, scaffold.authenticatedUrl)
    let navigations = 0
    page.on('framenavigated', () => { navigations++ })
    const entryId = await scaffold.ctx.loader.create({ name: '@fixture/live-client' })
    const live = page.locator('[data-live-client]')
    await live.waitFor()
    const fiber = scaffold.ctx.loader.resolve(entryId).fiber!
    let hostDisposed = false
    fiber.ctx.effect(() => async () => { await cleanup; hostDisposed = true })
    scaffold.ctx.loader.remove(entryId)
    await expect.poll(() => live.count()).toBe(0)
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.liveDisposals)).toBe('1')
    expect(await page.locator('style[data-plugin="@fixture/live-client"]').count()).toBe(0)
    await page.evaluate(() => { window.dispatchEvent(new Event('dsh-fixture-ping')) })
    expect(await page.evaluate(() => document.documentElement.dataset.liveHits)).toBeUndefined()
    expect(hostDisposed).toBe(false)
    expect(scaffold.ctx.loader.ctx.fiber.uid).toBe(host)
    expect(navigations).toBe(0)
    release()
    while (fiber.inertia !== undefined) await fiber.inertia
    expect(hostDisposed).toBe(true)
  } finally {
    await browser.close()
  }
})
