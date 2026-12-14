/** Run only against a fresh, isolated Spring server with SimulatedSmsSender and mock-alipay. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const environment = vi.hoisted(() => ({ path: '', origin: 'http://127.0.0.1:43791' }))
vi.mock('electron', () => ({
  app: { getPath: () => environment.path }, dialog: {},
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s),
    decryptString: (bytes: Buffer) => bytes.toString() },
}))
vi.mock('../src/sprix-legacy-agent.ts', () => ({ sprixTestOrigin: environment.origin, legacyAgent: vi.fn() }))
import { createMarketClient } from '../src/sprix-market.ts'

it.runIf(process.env.SPRIX_LOCAL_INTEGRATION === '1')('uses the local Sprix API for OTP, session recovery, market and settlement', async () => {
  environment.path = await mkdtemp(join(tmpdir(), 'sprix-local-integration-'))
  const http = globalThis.fetch
  let code = ''
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    if (url.origin !== environment.origin) throw new Error('Local test cannot call other services')
    const response = await http(url, init)
    if (url.pathname === '/api/auth/sms/send') code = (await response.clone().json()).debugCode
    return response
  })
  try {
    const desktop = createMarketClient()
    const phone = '130' + String(Date.now()).slice(-8)
    const sms = await desktop.request('sms', { phone })
    expect(sms).not.toHaveProperty('debugCode')
    expect(Boolean(code)).toBe(true)
    await expect(desktop.request('login', { phone, code, agreed: 'yes' })).resolves.toMatchObject({ status: 'signed-in' })
    const restored = createMarketClient()
    await expect(restored.request('session')).resolves.toBe(true)
    const { id: accountId } = await restored.request('accountProfile')
    const catalog = await restored.request('desktopCatalog', { accountId })
    expect(Array.isArray(catalog.applications)).toBe(true)
    expect(Array.isArray(catalog.campaigns)).toBe(true)
    await expect(restored.request('discover', { accountId })).resolves.toMatchObject({ items: [] })
    await expect(restored.request('listings', { accountId })).resolves.toMatchObject({ items: [], points: 0, quota: { remaining: 3 } })
    const options = await restored.request('rechargeOptions', { accountId })
    expect(options.testRechargeEnabled).toBe(true)
    expect(options.paymentProvider).toBe('mock-alipay')
    const request = { accountId, planCode: 'VALUE_10_V2', amount: '10', points: '100', confirmed: 'yes' }
    await expect(restored.request('testRecharge', request)).resolves.toEqual({ points: 100 })
    const order = await restored.request('createRecharge', { ...request, provider: 'mock-alipay' })
    expect(order.status).toBe('PENDING')
    expect(order.qrCodeImage.startsWith('data:image/svg+xml;base64,')).toBe(true)
    const balance = async () => (await restored.request('walletOverview', { accountId, tab: 'points', page: '1' })).points.balance
    expect(await balance()).toBe(100)
    for (let i = 0; i < 2; i++) {
      const notify = await http(environment.origin + '/api/payments/alipay/notify', { method: 'POST', redirect: 'error',
        body: new URLSearchParams({ mock_signature: 'valid', app_id: 'mock-alipay-app', out_trade_no: order.merchantOrderNo,
          trade_no: '20261214' + phone, trade_status: 'TRADE_SUCCESS', total_amount: '10.00' }) })
      expect(await notify.text()).toBe('success')
    }
    await expect(restored.request('refreshRecharge', { accountId, id: order.id })).resolves.toMatchObject({ status: 'PAID' })
    expect(await balance()).toBe(200)
    await expect(restored.request('listings', { accountId })).resolves.toMatchObject({ points: 200 })
  } finally {
    vi.unstubAllGlobals()
    await rm(environment.path, { recursive: true, force: true })
  }
}, 30000)
