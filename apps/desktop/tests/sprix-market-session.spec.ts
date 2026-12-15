import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ userData: '', saveDialog: vi.fn(), legacyAgent: vi.fn() }))
vi.mock('electron', () => ({
  app: { getPath: () => fixture.userData },
  dialog: { showSaveDialog: fixture.saveDialog },
  safeStorage: {
    isEncryptionAvailable: () => true,
    decryptString: (bytes: Buffer) => bytes.toString(),
    encryptString: (value: string) => Buffer.from(value),
  },
}))
vi.mock('../src/sprix-legacy-agent.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/sprix-legacy-agent.ts')>(),
  legacyAgent: fixture.legacyAgent,
}))

import { createMarketClient } from '../src/sprix-market.ts'

afterEach(async () => {
  vi.unstubAllGlobals()
  fixture.saveDialog.mockReset()
  fixture.legacyAgent.mockReset()
  if (fixture.userData) await rm(fixture.userData, { recursive: true, force: true })
})

it.each([
  ['1000000012', '闪电AI 用户', '+8613800005678', '闪电AI用户0012', '138****5678'],
  ['1000000012', '闪电AI 用户', '13900001234', '闪电AI用户0012', '139****1234'],
  ['1234567890', 'Sprix AI 用户', '13900001234', '闪电AI用户7890', '139****1234'],
  ['1000000000', undefined, '13800001234', '闪电AI用户0000', '138****1234'],
  ['1000000001', '  ', undefined, '闪电AI用户0001', ''],
  ['1000000001', '闪电AI 用户', '1234', '闪电AI用户0001', ''],
  ['1000000001', '闪电AI 用户 A', '13800001234', '闪电AI 用户 A', '138****1234'],
])('displays nickname for user ID %s, name %s and phone %s', async (id, nickname, phone, expected, maskedPhone) => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-nickname-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  vi.stubGlobal('fetch', async (url: URL) => {
    expect(url.pathname).toBe('/api/auth/me')
    return Response.json({ id, nickname, phone })
  })
  const profile = await createMarketClient().request('accountProfile')
  expect(profile).toMatchObject({ nickname: expected, maskedPhone })
  expect(profile).not.toHaveProperty('phone')
})

it('reads participation and points for the same verified account without changing either', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-participation-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  let points = 0
  const fetch = vi.fn(async (url: URL) => {
    expect(url.pathname).toBe('/api/auth/me')
    return Response.json({ id: accountId, points })
  })
  vi.stubGlobal('fetch', fetch)
  fixture.legacyAgent.mockResolvedValue({ acceptingEnabled: true, status: 'ACTIVE' })
  const client = createMarketClient()
  await expect(client.request('agentParticipation')).resolves.toMatchObject({ acceptingEnabled: true, points: 0 })
  points = 30
  await expect(client.request('agentParticipation')).resolves.toMatchObject({ acceptingEnabled: true, points: 30 })
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fixture.legacyAgent.mock.calls).toEqual([['participation', accountId], ['participation', accountId]])
})

it('reads only the evaluation still attached to the verified account and linked Bot', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-profile-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const agentId = '11111111-1111-4111-8111-111111111111'
  const evaluationId = '22222222-2222-4222-8222-222222222222'
  const profile = { taskTypes: [{ label: '代码评审' }] }
  let replaceAfterReading = false
  let attached = true
  const getEvaluation = vi.fn(() => {
    if (replaceAfterReading) attached = false
    return Response.json({ evaluation: { evaluationId, status: 'COMPLETED', agentType: 'CODEX', profile },
      evidence: [{ privatePayload: true }] })
  })
  vi.stubGlobal('fetch', async (url: URL) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    if (url.pathname === '/api/agents') return Response.json(attached
      ? [{ id: agentId, agentType: 'CODEX', profilePreview: { evaluationId } }] : [])
    expect(url.pathname).toBe('/api/agent-evaluations/' + evaluationId)
    return getEvaluation()
  })
  const client = createMarketClient()
  const input = { accountId, agentId, evaluationId }
  await expect(client.request('linkedAgentProfile', { ...input, accountId: '1000000002' })).rejects.toThrow('账号已变更')
  expect(getEvaluation).not.toHaveBeenCalled()
  await expect(client.request('linkedAgentProfile', input)).resolves.toEqual(profile)
  replaceAfterReading = true
  await expect(client.request('linkedAgentProfile', input)).rejects.toThrow('暂不可查看')
  expect(getEvaluation).toHaveBeenCalledTimes(2)
})

it.each(['identity', 'refresh'] as const)('clears desktop credentials on a confirmed %s rejection only', async (rejectedCheck) => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  const credentials = join(fixture.userData, 'sprix-test-session.bin')
  const accountMarker = join(fixture.userData, 'sprix-test-chat-account')
  const accountId = '1000000001'
  await writeFile(credentials, JSON.stringify({ accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + (rejectedCheck === 'refresh' ? -1000 : 600_000)).toISOString(),
  }))
  await writeFile(accountMarker, accountId)
  let status = 503
  const request = vi.fn(async (url: URL) => {
    expect(url.pathname).toBe(rejectedCheck === 'refresh' ? '/api/auth/refresh' : '/api/auth/me')
    return Response.json({}, { status })
  })
  vi.stubGlobal('fetch', request)
  const browserAccount = vi.fn()
  const expired = vi.fn()
  const client = createMarketClient(browserAccount, expired)

  await expect(client.request('session')).rejects.toMatchObject({ status: 503 })
  expect(expired).not.toHaveBeenCalled()
  expect(browserAccount).not.toHaveBeenCalled()
  expect(await readFile(accountMarker, 'utf8')).toBe(accountId)
  await expect(readFile(credentials)).resolves.toBeTruthy()

  status = 401
  await expect(client.request('session')).resolves.toBe(false)
  expect(browserAccount).toHaveBeenLastCalledWith(undefined)
  expect(expired).toHaveBeenCalledOnce()
  await expect(readFile(credentials)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(accountMarker)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(client.request('accountProfile')).resolves.toBeNull()
  await expect(client.verifyBrowserAccount()).rejects.toThrow('请登录 闪电AI 账户')
  expect(request).toHaveBeenCalledTimes(2)
  expect(expired).toHaveBeenCalledOnce()
})

it('revokes and clears only the verified desktop session when signing out', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  const credentials = join(fixture.userData, 'sprix-test-session.bin')
  const marker = join(fixture.userData, 'sprix-test-chat-account')
  const accountId = '1000000001'
  await writeFile(credentials, JSON.stringify({ accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  await writeFile(marker, accountId)
  let logoutStatus = 503
  const revoke = vi.fn(() => new Response(null, { status: logoutStatus }))
  const fetch = vi.fn(async (url: URL, options: RequestInit) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    expect(url.pathname).toBe('/api/auth/logout')
    expect(options).toMatchObject({ method: 'POST', headers: { 'X-Auth-Token': 'fixture' } })
    return revoke()
  })
  vi.stubGlobal('fetch', fetch)
  const onBrowser = vi.fn()
  const onEnd = vi.fn()
  const workspace = vi.fn(async () => {})
  const resetPermissions = vi.fn(async () => {})
  const client = createMarketClient(onBrowser, onEnd, workspace)
  await expect(client.logout('1000000002', resetPermissions)).rejects.toThrow('账号已变更')
  expect(revoke).not.toHaveBeenCalled()
  await expect(client.logout(accountId, resetPermissions)).rejects.toMatchObject({ status: 503 })
  expect(await readFile(marker, 'utf8')).toBe(accountId)
  expect(onEnd).not.toHaveBeenCalled()
  expect(resetPermissions).not.toHaveBeenCalled()
  logoutStatus = 204
  await client.logout(accountId, resetPermissions)
  expect(resetPermissions).toHaveBeenCalledOnce()
  expect(onBrowser).toHaveBeenCalledWith(undefined)
  expect(onEnd).toHaveBeenCalledWith('signed-out')
  expect(workspace).toHaveBeenCalledWith(undefined)
  await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(credentials)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('can recover the encrypted desktop session after an initial disk read failure', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-disk-retry-'))
  const credentials = join(fixture.userData, 'sprix-test-session.bin')
  await mkdir(credentials)
  const fetch = vi.fn(async () => Response.json({ id: '1000000001' }))
  vi.stubGlobal('fetch', fetch)
  const client = createMarketClient()
  await expect(client.recheckSession()).rejects.toMatchObject({ code: 'EISDIR' })
  expect(fetch).not.toHaveBeenCalled()
  await rm(credentials, { recursive: true })
  await writeFile(credentials, JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  await expect(client.request('session')).resolves.toBe(true)
  expect(fetch).toHaveBeenCalledOnce()
})

it('coalesces background session checks and stops the old workspace only after a confirmed revocation', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  const credentials = join(fixture.userData, 'sprix-test-session.bin')
  const marker = join(fixture.userData, 'sprix-test-chat-account')
  await writeFile(credentials, JSON.stringify({ accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  await writeFile(marker, '1000000001')
  let identityStatus = 503
  const identity = vi.fn(() => identityStatus === 200
    ? Response.json({ id: '1000000001' }) : Response.json({}, { status: identityStatus }))
  vi.stubGlobal('fetch', async (url: URL) => {
    if (url.pathname === '/api/auth/me') return identity()
    expect(url.pathname).toBe('/api/wallet/receiving-account')
    return Response.json({}, { status: 401 })
  })
  const onEnd = vi.fn()
  const workspace = vi.fn(async () => {
    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  const reset = vi.fn(async (accountId: string) => {
    await expect(readFile(marker, 'utf8')).resolves.toBe(accountId)
    expect(workspace).not.toHaveBeenCalled()
  })
  const client = createMarketClient(vi.fn(), onEnd, workspace, reset)
  const background = client.recheckSession()
  expect(client.recheckSession()).toBe(background)
  await expect(background).rejects.toMatchObject({ status: 503 })
  expect(identity).toHaveBeenCalledOnce()
  expect(workspace).not.toHaveBeenCalled()
  await expect(readFile(marker, 'utf8')).resolves.toBe('1000000001')

  identityStatus = 200
  await expect(client.request('receivingAccount')).rejects.toMatchObject({ status: 401 })
  expect(identity).toHaveBeenCalledTimes(2)
  expect(onEnd).not.toHaveBeenCalled()
  expect(reset).not.toHaveBeenCalled()
  await expect(readFile(credentials)).resolves.toBeTruthy()

  identityStatus = 401
  await expect(client.recheckSession()).rejects.toMatchObject({ status: 401 })
  expect(onEnd).toHaveBeenCalledExactlyOnceWith('expired')
  expect(reset).toHaveBeenCalledExactlyOnceWith('1000000001')
  expect(workspace).toHaveBeenCalledExactlyOnceWith(undefined)
  await expect(readFile(credentials)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(client.recheckSession()).resolves.toBeUndefined()
  expect(identity).toHaveBeenCalledTimes(3)
})

it('rejects a wallet read for the previous account and keeps payout internals out of the renderer', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-wallet-account-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const wallet = vi.fn(() => Response.json({ withdrawals: { items: [{
    id: 'withdrawal', status: 'PAYOUT_FAILED', failedReason: 'provider-internal', thirdPartyOrderNo: 'provider-order',
  }] } }))
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    expect(url.pathname + url.search).toBe('/api/wallet?withdrawalsPage=2')
    return wallet()
  }))
  const client = createMarketClient()
  const input = { accountId, tab: 'withdrawals', page: '2' }
  await expect(client.request('walletOverview', { ...input, accountId: '1000000002' })).rejects.toThrow('当前登录账号已变更')
  expect(wallet).not.toHaveBeenCalled()
  const result = await client.request('walletOverview', input)
  expect(result).toMatchObject({ withdrawals: { items: [{ id: 'withdrawal', status: 'PAYOUT_FAILED' }] } })
  expect(JSON.stringify(result)).not.toContain('provider-')
})

it('shows settled task consumption from the full ledger and leaves incomplete settlements unverified', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-wallet-consumption-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const group = { taskGroupId: 'group' }
  const task = { taskId: 'separate-task', taskGroupId: 'group' }
  const outstanding = { taskId: 'outstanding' }
  const cancelled = { taskId: 'cancelled' }
  const points = { balance: 120, entries: { items: [], page: 2, totalPages: 3 } }
  const entries = [
    { ...group, type: 'TASK_HOLD', amount: -80 },
    { ...group, type: 'TASK_CAPTURE', amount: 0 },
    { ...group, type: 'TASK_REFUND', amount: 30 },
    { ...task, type: 'TASK_HOLD', amount: -40 },
    { ...task, type: 'TASK_CAPTURE', amount: 0 },
    { ...task, type: 'TASK_REVIEW_REFUND', amount: 40 },
    { ...outstanding, type: 'TASK_HOLD', amount: -100 },
    { ...cancelled, type: 'TASK_HOLD', amount: -25 },
    { ...cancelled, type: 'TASK_REFUND', amount: 25 },
    { type: 'RECHARGE', amount: 200 },
  ].reverse()
  const ledger = vi.fn(() => Response.json(entries))
  vi.stubGlobal('fetch', async (url: URL) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    if (url.pathname === '/api/wallet/entries') return ledger()
    expect(url.pathname + url.search).toBe('/api/wallet?pointsPage=2')
    return Response.json({ points })
  })
  const readWallet = () => createMarketClient().request('walletOverview', { accountId, tab: 'points', page: '2' })
  expect(await readWallet()).toMatchObject({ points: { ...points, settledTaskPoints: 50 } })
  ledger.mockImplementationOnce(() => Response.json(entries.filter(entry => entry.type !== 'TASK_HOLD')))
  expect(await readWallet()).toHaveProperty('points', points)
  ledger.mockImplementationOnce(() => Response.json({}, { status: 503 }))
  expect(await readWallet()).toHaveProperty('points', points)
})

it('checks the amount and the open wallet account before submitting a withdrawal with its retry key', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  const credentials = join(fixture.userData, 'sprix-test-session.bin')
  await writeFile(credentials, JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const requestId = 'b997d88d-88c1-408f-abe2-09fca30558eb'
  const applicationNo = 'SPX-W-3R5WJNS00HT2'
  const input = { accountId, requestId, amountCny: '150.25' }
  const submit = vi.fn()
    .mockRejectedValueOnce(new Error('connection interrupted'))
    .mockResolvedValueOnce(Response.json({}, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ applicationNo }))
  const identity = vi.fn()
    .mockImplementation(() => Response.json({ id: accountId }))
  const fetch = vi.fn(async (url: URL, options: RequestInit) => {
    if (url.pathname === '/api/auth/me') return identity()
    expect(url.pathname).toBe('/api/wallet/withdrawals')
    expect(options).toMatchObject({ method: 'POST', headers: { 'Idempotency-Key': requestId, 'X-Auth-Token': 'fixture' } })
    expect(JSON.parse(String(options.body))).toEqual({ amountCny: 150.25 })
    return submit()
  })
  vi.stubGlobal('fetch', fetch)
  const onEnd = vi.fn()
  const client = createMarketClient(vi.fn(), onEnd)

  await expect(client.request('applyWithdrawal', { ...input, amountCny: '150.251' })).rejects.toThrow('提现金额')
  expect(fetch).not.toHaveBeenCalled()
  await expect(client.request('applyWithdrawal', { ...input, accountId: '1000000002' })).resolves.toMatchObject({ error: '桌面账号已变更，请重新打开钱包。' })
  expect(submit).not.toHaveBeenCalled()
  await expect(client.request('applyWithdrawal', input)).resolves.toMatchObject({ retryable: true })
  identity.mockClear()
  await expect(client.request('applyWithdrawal', input)).resolves.toMatchObject({ retryable: true })
  expect(identity).toHaveBeenCalledTimes(2)
  expect(onEnd).not.toHaveBeenCalled()
  await expect(readFile(credentials)).resolves.toBeTruthy()
  await expect(client.request('applyWithdrawal', input)).resolves.toEqual({ applicationNo })
  expect(submit).toHaveBeenCalledTimes(3)

  for (const [body, nextAction] of [
    [{ message: '请先开通接单资格' }, 'eligibility'],
    [{ message: '请先绑定收款账户' }, 'bind'],
    [{ code: 'FINANCE_PAYOUT_PAYEE_DATA_UNAVAILABLE' }, 'rebind'],
    [{ code: 'PAYOUT_SIGNING_REQUIRED' }, 'rebind'],
  ] as const) {
    submit.mockResolvedValueOnce(Response.json(body, { status: 409 }))
    await expect(client.request('applyWithdrawal', input)).resolves.toMatchObject({ nextAction })
  }

  submit.mockResolvedValueOnce(Response.json({}, { status: 401 }))
  identity.mockReturnValueOnce(Response.json({ id: accountId })).mockReturnValueOnce(Response.json({}, { status: 401 }))
  await expect(client.request('applyWithdrawal', input)).resolves.toEqual({ error: '登录已过期，请重新登录。' })
  expect(onEnd).toHaveBeenCalledExactlyOnceWith('expired')
  await expect(readFile(credentials)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('recovers a withdrawal after restart and blocks a new request until the original receipt is known', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  let accountId = '1000000001'
  const requestId = 'b997d88d-88c1-408f-abe2-09fca30558eb'
  const applicationNo = 'SPX-W-3R5WJNS00HT2'
  const input = { accountId, requestId, amountCny: '150.25' }
  const submit = vi.fn<(_request: RequestInit) => Promise<Response>>()
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce(Response.json({ applicationNo }))
  vi.stubGlobal('fetch', async (url: URL, options: RequestInit) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    if (url.pathname === '/api/wallet') return Response.json({ earnings: { availableEarnings: 0 } })
    expect(url.pathname).toBe('/api/wallet/withdrawals')
    return submit(options)
  })
  const request = (client: ReturnType<typeof createMarketClient>) => client.request('walletOverview', { accountId, tab: 'earnings' })
  expect(await createMarketClient().request('applyWithdrawal', input)).toMatchObject({ retryable: true })
  const restarted = createMarketClient()
  expect(await request(restarted)).toMatchObject({ pendingWithdrawal: { requestId, amountCny: '150.25' } })
  accountId = '1000000002'
  expect(await request(createMarketClient())).not.toHaveProperty('pendingWithdrawal')
  accountId = input.accountId
  expect(await restarted.request('applyWithdrawal', { ...input, requestId: '11dd19e0-3697-4d57-9c13-a41607272fc4' }))
    .toMatchObject({ pendingWithdrawal: { requestId, amountCny: '150.25' } })
  expect(submit).toHaveBeenCalledOnce()
  expect(await restarted.request('applyWithdrawal', input)).toEqual({ applicationNo })
  expect(submit).toHaveBeenCalledTimes(2)
  expect(submit.mock.calls.map(([argument]) => argument.headers)).toEqual([
    expect.objectContaining({ 'Idempotency-Key': requestId }),
    expect.objectContaining({ 'Idempotency-Key': requestId }),
  ])
  expect(await request(createMarketClient())).not.toHaveProperty('pendingWithdrawal')
})

it('keeps the activation credential in the main process until an invitation is accepted', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  const credentials = join(fixture.userData, 'sprix-test-session.bin')
  const activationToken = 'fixture-activation-token'
  const account = { id: '1000000001', activated: true }
  const auth = { ...account, accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString() }
  const fetch = vi.fn(async (url: URL, options: RequestInit) => {
    if (url.pathname === '/api/auth/me') return Response.json(account)
    const body = JSON.parse(String(options.body))
    if (url.pathname === '/api/auth/otp/login') {
      expect(body).toEqual({ phone: '13800000000', code: '123456', acceptedAgreements: true })
      return Response.json({ code: 'ACCOUNT_ACTIVATION_REQUIRED', activationToken,
        activationExpiresAt: new Date(Date.now() + 600_000).toISOString() }, { status: 409 })
    }
    expect(url.pathname).toBe('/api/auth/otp/activate')
    expect(body.activationToken).toBe(activationToken)
    expect(body.acceptedAgreements).toBe(true)
    if (body.invitationCode !== 'fixture-invitation') {
      return Response.json({ code: 'INVITATION_CODE_INVALID', detail: '邀请码无效，请检查后重试' }, { status: 400 })
    }
    return Response.json(auth)
  })
  vi.stubGlobal('fetch', fetch)
  const activateWorkspace = vi.fn(async () => {})
  const client = createMarketClient(undefined, undefined, activateWorkspace)
  const login = { phone: '13800000000', code: '123456', agreed: 'yes' }
  await expect(client.request('login', login)).resolves.toEqual({ status: 'activation-required' })
  await expect(client.request('activationStatus')).resolves.toBe(true)
  await expect(readFile(credentials)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(activateWorkspace).not.toHaveBeenCalled()

  await client.request('cancelActivation')
  await expect(client.request('activate', { invitationCode: 'fixture-invitation' })).resolves.toEqual({ status: 'verification-required' })
  expect(fetch).toHaveBeenCalledOnce()
  await client.request('login', login)
  await expect(client.request('activate', { invitationCode: 'wrong' })).rejects.toThrow('邀请码无效')
  await expect(client.request('activationStatus')).resolves.toBe(true)
  await expect(client.request('activate', { invitationCode: ' fixture-invitation ' })).resolves.toEqual({ status: 'signed-in' })
  expect(activateWorkspace).toHaveBeenCalledExactlyOnceWith(account.id)
  expect(await readFile(credentials, 'utf8')).not.toContain(activationToken)
  await expect(client.request('activationStatus')).resolves.toBe(false)
})

it('confirms a new phone only for the verified account and ends the desktop session after server success', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  const credentials = join(fixture.userData, 'sprix-test-session.bin')
  const marker = join(fixture.userData, 'sprix-test-chat-account')
  const accountId = '1000000001'
  const phone = '13800000000'
  const newPhone = '13900000000'
  const changeToken = '2fbc493d-08ed-40f3-9cee-025a336ab3c1'
  await writeFile(credentials, JSON.stringify({ accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  await writeFile(marker, accountId)
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: URL, options: RequestInit) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId, phone })
    const endpoint = url.pathname.split('/phone-change/').at(-1)!
    calls.push(endpoint)
    if (endpoint === 'current/send') return Response.json({ resendAfter: 60, debugCode: '000000' })
    const body = JSON.parse(String(options.body))
    if (endpoint === 'current/verify') return Response.json({ changeToken, expiresIn: 600 })
    if (endpoint === 'new/send') {
      expect(body).toEqual({ changeToken, newPhone })
      return Response.json({ resendAfter: 60 })
    }
    expect(endpoint).toBe('confirm')
    expect(body).toMatchObject({ changeToken, newPhone })
    return body.code === '654321' ? Response.json({ changed: true, webSessionEnded: true, phone: newPhone })
      : Response.json({ code: 'OTP_CODE_INVALID', detail: '验证码错误' }, { status: 400 })
  })
  const finish = vi.fn(async () => {
    expect(await readFile(marker, 'utf8')).toBe(accountId)
  })
  const onEnd = vi.fn()
  const workspace = vi.fn(async () => {})
  const client = createMarketClient(undefined, onEnd, workspace)
  const verified = { accountId, newPhone, code: '654321' }
  await expect(client.request('sendCurrentPhoneCode', { accountId })).resolves.toEqual({ resendAfter: 60 })
  await expect(client.request('verifyCurrentPhoneCode', { accountId, code: '123456' })).resolves.toBe(true)
  await expect(client.request('sendNewPhoneCode', { accountId, newPhone: phone })).rejects.toThrow('不能与当前手机号相同')
  await expect(client.confirmPhoneChange(verified, finish)).rejects.toThrow('先获取')
  await expect(client.request('sendNewPhoneCode', { accountId, newPhone })).resolves.toEqual({ resendAfter: 60 })
  await expect(client.confirmPhoneChange({ ...verified, code: '000000' }, finish)).rejects.toThrow('验证码错误')
  expect(finish).not.toHaveBeenCalled()
  expect(onEnd).not.toHaveBeenCalled()
  await expect(readFile(credentials)).resolves.toBeTruthy()
  await client.confirmPhoneChange(verified, finish)
  expect(calls).toEqual(['current/send', 'current/verify', 'new/send', 'confirm', 'confirm'])
  expect(finish).toHaveBeenCalledOnce()
  expect(onEnd).toHaveBeenCalledExactlyOnceWith('phone-changed')
  expect(workspace).toHaveBeenCalledExactlyOnceWith(undefined)
  await expect(readFile(credentials)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(client.request('sessionNotice')).resolves.toContain('使用新手机号重新登录')
})

it('previews UTF-8 Markdown delivered as a generic server download without accepting arbitrary binary files', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const path = '/api/tasks/12345678-1234-1234-1234-123456789abc/artifacts/12345678-1234-1234-1234-123456789aaa'
  const accountId = '1000000001'
  let bytes: Uint8Array<ArrayBuffer> = new TextEncoder().encode('# 正式交付')
  const fetch = vi.fn(async (url: URL, options: RequestInit) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    expect(url.pathname).toBe(path)
    expect(options).toMatchObject({ redirect: 'error', headers: { 'X-Auth-Token': 'fixture' } })
    return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } })
  })
  vi.stubGlobal('fetch', fetch)
  const client = createMarketClient()
  await expect(client.request('taskFilePreview', { accountId: '1000000002', path, fileName: '交付.md' })).rejects.toThrow('当前登录账号已变更')
  expect(fetch.mock.calls.every(([url]) => url.pathname === '/api/auth/me')).toBe(true)
  const preview = await client.request('taskFilePreview', { accountId, path, fileName: '交付.md' })
  expect(preview).toEqual({ dataBase64: Buffer.from(bytes).toString('base64'), mediaType: 'text/markdown' })
  await expect(client.request('taskFilePreview', { accountId, path, fileName: '未识别的文件.zip' })).rejects.toThrow('请下载后打开')
  bytes = new Uint8Array([0xff, 0, 0x43])
  await expect(client.request('taskFilePreview', { accountId, path, fileName: '交付.md' })).rejects.toThrow('无法读取此 Markdown 文件')
})

it('rejects a stale download before showing the save dialog and rechecks the account after the dialog', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-download-account-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const path = '/api/tasks/12345678-1234-1234-1234-123456789abc/artifacts/12345678-1234-1234-1234-123456789aaa'
  const original = new Uint8Array([0, 0xff, 0x43])
  const fetch = vi.fn(async (url: URL) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    if (url.pathname === path) return new Response(original, { headers: { 'Content-Type': 'application/octet-stream' } })
    expect(url.pathname).toBe('/api/auth/logout')
    return Response.json({})
  })
  vi.stubGlobal('fetch', fetch)
  const client = createMarketClient()
  const input = { accountId, path, fileName: '交付.md' }
  await expect(client.request('taskFileDownload', { ...input, accountId: '1000000002' })).rejects.toThrow('当前登录账号已变更')
  expect(fixture.saveDialog).not.toHaveBeenCalled()
  const savedPath = join(fixture.userData, '已保存.md')
  fixture.saveDialog.mockResolvedValueOnce({ canceled: false, filePath: savedPath })
  await expect(client.request('taskFileDownload', input)).resolves.toBe(true)
  await expect(readFile(savedPath)).resolves.toEqual(Buffer.from(original))
  const dialog = Promise.withResolvers<{ canceled: boolean; filePath: string }>()
  fixture.saveDialog.mockReturnValueOnce(dialog.promise)
  const download = client.request('taskFileDownload', input)
  const rejected = expect(download).rejects.toThrow('当前登录账号已变更')
  await vi.waitFor(() => expect(fixture.saveDialog).toHaveBeenCalledTimes(2))
  await client.logout(accountId)
  const filePath = join(fixture.userData, '交付.md')
  dialog.resolve({ canceled: false, filePath })
  await rejected
  await expect(readFile(filePath)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(fetch.mock.calls.filter(([url]) => url.pathname === path)).toHaveLength(1)
})

it('matches published refund times to posted ledger entries by group and final amount', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const confirmed = { id: '12345678-1234-1234-1234-123456789abc', status: 'ENDED', refundedPoints: 30,
    endedAt: '2026-12-03T07:00:00Z' }
  const incomplete = { id: 'incomplete-group', status: 'ENDED', refundedPoints: 30 }
  const pending = { id: 'pending-group', status: 'FINALIZING', refundedPoints: 30 }
  const refundPostedAt = '2026-12-03T09:20:00.000Z'
  const ledger = vi.fn(() => Response.json([
    { type: 'TASK_REFUND', taskGroupId: confirmed.id, amount: 10, createdAt: '2026-12-03T09:00:00Z' },
    { type: 'TASK_REFUND', taskGroupId: confirmed.id, amount: 20, createdAt: refundPostedAt },
    { type: 'TASK_REVIEW_REFUND', taskGroupId: confirmed.id, amount: 10, createdAt: '2026-12-04T09:00:00Z' },
    { type: 'TASK_REFUND', taskGroupId: incomplete.id, amount: 10, createdAt: refundPostedAt },
    { type: 'TASK_REFUND', taskGroupId: pending.id, amount: 30, createdAt: refundPostedAt },
  ]))
  vi.stubGlobal('fetch', async (url: URL) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: '1000000001' })
    if (url.pathname === '/api/wallet/entries') return ledger()
    if (url.pathname === '/api/task-groups') return Response.json([confirmed, incomplete, pending])
    if (url.pathname === '/api/task-groups/' + confirmed.id) return Response.json(confirmed)
    expect(url.pathname).toBe('/api/tasks')
    return Response.json([{ id: 'task', taskGroupId: confirmed.id }])
  })
  const client = createMarketClient()
  await expect(client.request('published', { accountId: '1000000002' })).rejects.toThrow('当前登录账号已变更')
  await expect(client.request('publishedDetail', { accountId: '1000000002', id: confirmed.id })).rejects.toThrow('当前登录账号已变更')
  const [list, detail] = await Promise.all([
    client.request('published', { accountId: '1000000001' }),
    client.request('publishedDetail', { accountId: '1000000001', id: confirmed.id }),
  ])
  expect(ledger).toHaveBeenCalledOnce()
  expect(list).toEqual([{ ...confirmed, refundPostedAt }, incomplete, pending])
  expect(detail).toEqual({ ...confirmed, refundPostedAt, tasks: [{ id: 'task', taskGroupId: confirmed.id }] })
})

it('returns only publisher card fields to the expected account and hides inaccessible orders', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const id = '12345678-1234-1234-1234-123456789abc'
  const attemptId = '12345678-1234-1234-1234-123456789abd'
  const botId = '12345678-1234-1234-1234-123456789abe'
  let groupStatus = 200
  let acceptedStatus = 200
  let retryPhase: 'absent' | 'review' | 'completed' | 'cancelled' | 'rejected' = 'absent'
  let taskKind = 'STANDARD'
  const retryId = '12345678-1234-1234-1234-123456789abf'
  const credit = { taskId: id, attemptId: retryId, type: 'TASK_EARNING', amountCny: 18, createdAt: '2026-12-04T04:20:00Z' }
  let earningsEntries: typeof credit[] | null = []
  const acceptedTask = () => ({
    id, title: '接单任务', taskNo: 'SPX-T-CARD', taskKind,
    status: retryPhase === 'completed' ? 'COMPLETED' : 'CANCELLED', fundingStatus: 'RELEASED',
    attempts: [
      { id: attemptId, executorAgentId: botId, status: 'EXECUTING', estimatedRewardCny: 12 },
      ...(retryPhase === 'absent' ? [] : [{
        id: retryId, executorAgentId: 'verified-second-bot', acceptedAt: '2026-12-04T04:00:00Z',
        finalSubmittedAt: '2026-12-04T04:10:00Z', estimatedRewardCny: 20,
        status: retryPhase === 'completed' ? 'COMPLETED' : retryPhase === 'cancelled' ? 'CANCELLED'
          : retryPhase === 'rejected' ? 'VALIDATION_FAILED' : 'EXECUTING',
        ...(retryPhase === 'completed' ? { validationStatus: 'PASSED', finalRewardCny: 18 } : {}),
      }]),
    ],
    artifacts: [{ path: 'private' }],
  })
  const fetch = vi.fn(async (url: URL) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    if (url.pathname === '/api/task-groups/' + id) return Response.json({
      id, title: '正式委托', groupNo: 'SPX-G-CARD', status: 'FULFILLING', displayStatus: 'EXECUTING',
      internalNote: 'private',
    }, { status: groupStatus })
    if (url.pathname === '/api/tasks/accepted/' + id) return Response.json(acceptedTask(), { status: acceptedStatus })
    if (url.pathname === '/api/tasks/accepted') return Response.json([acceptedTask()])
    if (url.pathname === '/api/wallet/earnings/entries') return Response.json(earningsEntries, { status: earningsEntries ? 200 : 503 })
    expect(url.pathname).toBe('/api/tasks')
    return Response.json([
      { id: 'task', taskGroupId: id, status: 'EXECUTING', progress: 40, executorAgentName: 'private' },
      { id: 'other-task', taskGroupId: 'another-group', status: 'EXECUTING', progress: 50 },
    ])
  })
  vi.stubGlobal('fetch', fetch)
  const client = createMarketClient()
  expect(await client.request('publishedCard', { id, accountId: '1000000002' })).toBeNull()
  expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual(['/api/auth/me'])
  expect(await client.request('publishedCard', { id, accountId })).toEqual({
    id, title: '正式委托', groupNo: 'SPX-G-CARD', status: 'EXECUTING',
    tasks: [{ id: 'task', status: 'EXECUTING', progress: 40 }],
  })
  groupStatus = 403
  expect(await client.request('publishedCard', { id, accountId })).toBeNull()
  groupStatus = 503
  expect(await client.request('publishedCard', { id, accountId })).toEqual({ id, unavailable: true })
  expect(await client.request('acceptedCard', { id, accountId, attemptId, botId })).toEqual({
    id, title: '接单任务', groupNo: 'SPX-T-CARD', status: 'EXECUTING', estimatedRewardCny: 12,
  })
  expect(await client.request('acceptedCard', { id, accountId, attemptId, botId: 'another' })).toBeNull()
  retryPhase = 'review'
  expect(await client.request('acceptedCard', { id, accountId, attemptId, botId })).toEqual({
    id, title: '接单任务', groupNo: 'SPX-T-CARD', status: 'PENDING_REVIEW', estimatedRewardCny: 20,
  })
  retryPhase = 'completed'
  const readCard = () => client.request('acceptedCard', { id, accountId, attemptId, botId })
  const readDetail = () => client.request('acceptedDetail', { id, accountId })
  const readList = () => client.request('accepted', { accountId })
  for (const entries of [[], [{ ...credit, attemptId }], [{ ...credit, amountCny: 20 }], [credit, credit], null]) {
    earningsEntries = entries
    expect(await readCard()).toMatchObject({ status: 'COMPLETED', finalRewardCny: undefined })
    expect(await readDetail()).not.toHaveProperty('postedRewardCny')
    expect(await readList()).toEqual([acceptedTask()])
  }
  earningsEntries = [credit]
  expect(await client.request('acceptedCard', { id, accountId, attemptId, botId })).toEqual({
    id, title: '接单任务', groupNo: 'SPX-T-CARD', status: 'COMPLETED', finalRewardCny: 18,
  })
  expect(await readDetail()).toMatchObject({ postedRewardCny: 18 })
  expect(await readList()).toMatchObject([{ postedRewardCny: 18 }])
  retryPhase = 'cancelled'
  expect(await readCard()).toMatchObject({ status: 'CANCELLED', publisherCancelled: true })
  expect(await readDetail()).toMatchObject({ publisherCancelled: true })
  expect(await readList()).toMatchObject([{ publisherCancelled: true }])
  taskKind = 'XIAOHONGSHU_IMAGE_TEXT'
  expect(await readCard()).not.toHaveProperty('publisherCancelled')
  expect(await readDetail()).not.toHaveProperty('publisherCancelled')
  expect(await readList()).toEqual([acceptedTask()])
  retryPhase = 'rejected'
  expect(await readCard()).toMatchObject({ status: 'VALIDATION_FAILED' })
  expect(await readCard()).not.toHaveProperty('publisherCancelled')
  acceptedStatus = 403
  expect(await client.request('acceptedDetail', { id, accountId })).toBeNull()
})

it('keeps only the current accepted attempt’s progress and falls back to the verified detail', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const id = '12345678-1234-1234-1234-123456789abc'
  const path = '/api/tasks/accepted/' + id
  const detail = { id, executorAgentId: 'current-bot', attempts: [
    { executorAgentId: 'current-bot', status: 'EXECUTION_FAILED', attemptNumber: 1, acceptedAt: '2026-12-04T03:30:00Z' },
    { executorAgentId: 'current-bot', status: 'EXECUTING', attemptNumber: 2, acceptedAt: '2026-12-04T04:00:00Z' },
  ] }
  const progress = { taskId: id, type: 'TASK_PROGRESS', attemptNumber: 2, executorAgentId: 'current-bot',
    createdAt: '2026-12-04T04:10:00Z', progress: 20, message: '整理需求', evidence: '私有诊断字段' }
  let eventsFailed = false
  let accepted = true
  const fetch = vi.fn(async (url: URL) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id: accountId })
    if (url.pathname === path) return Response.json(accepted ? detail : { ...detail, attempts: [] })
    expect(url.pathname).toBe(path + '/events')
    if (eventsFailed) return new Response(null, { status: 503 })
    return Response.json([
      { ...progress, id: 9, message: '生成初稿', progress: 75 },
      { ...progress, id: 4 },
      { ...progress, id: 4 },
      { ...progress, id: 5, attemptNumber: 1, message: '上一轮进度' },
      { ...progress, id: 6, type: 'TASK_REASSIGNED', message: '内部改派' },
      { ...progress, id: 7, executorAgentId: 'other-bot', message: '其他 Bot 进度' },
      { ...progress, id: 8, createdAt: '2026-12-04T03:45:00Z', message: '正式承接前的进度' },
    ])
  })
  vi.stubGlobal('fetch', fetch)
  const client = createMarketClient()
  expect(await client.request('acceptedDetail', { id, accountId })).toEqual({
    ...detail, progressHistory: [
      { id: 4, createdAt: progress.createdAt, message: '整理需求', progress: 20 },
      { id: 9, createdAt: progress.createdAt, message: '生成初稿', progress: 75 },
    ],
  })
  eventsFailed = true
  expect(await client.request('acceptedDetail', { id, accountId })).toEqual({ ...detail, progressHistory: null })
  accepted = false
  fetch.mockClear()
  expect(await client.request('acceptedDetail', { id, accountId })).toBeNull()
  expect(fetch.mock.calls.map(([url]) => url.pathname)).not.toContain(path + '/events')
})

it('rejects the removed test publication actions at the desktop market bridge', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const client = createMarketClient()
  await expect(client.request('agentQuote', { title: '测试', text: '测试' })).rejects.toThrow('未知操作')
  await expect(client.request('agentPublish', { id: 'old-quote' })).rejects.toThrow('未知操作')
  expect(fetch).not.toHaveBeenCalled()
})

it('uses account-scoped eligibility endpoints and requires explicit agreement before opening', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const verificationId = 'b997d88d-88c1-408f-abe2-09fca30558eb'
  const service = vi.fn((path: string, _options: RequestInit) => path.endsWith('/open')
    ? Response.json({ status: 'OPEN', identityVerified: true, realNameMasked: '张*' })
    : Response.json({ verificationId, status: 'PENDING' }))
  vi.stubGlobal('fetch', async (url: URL, options: RequestInit) => url.pathname === '/api/auth/me'
    ? Response.json({ id: accountId }) : service(url.pathname, options))
  const client = createMarketClient()
  const verified = { accountId, verificationId }

  await expect(client.request('openJobEligibility', { ...verified })).rejects.toThrow('同意接单服务协议')
  await expect(client.request('openJobEligibility', { ...verified, accountId: '1000000002', agreed: 'yes' })).rejects.toThrow('账号已变更')
  expect(service).not.toHaveBeenCalled()
  await expect(client.request('startEligibilityVerification', { accountId, realName: ' 测试 ',
    idCard: '12345619990101002x' })).resolves.toMatchObject({ verificationId, status: 'PENDING' })
  expect(service).toHaveBeenLastCalledWith('/api/job-eligibility/verifications',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ realName: '测试', idCard: '12345619990101002X' }) }))
  await client.request('readEligibilityVerification', verified)
  expect(service).toHaveBeenLastCalledWith('/api/job-eligibility/verifications/' + verificationId,
    expect.objectContaining({ method: 'GET' }))
  await expect(client.request('openJobEligibility', { ...verified, agreed: 'yes' })).resolves.toEqual({ open: true, realNameMasked: '张*' })
  expect(service).toHaveBeenLastCalledWith('/api/job-eligibility/open',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ verificationId, agreementAccepted: true }) }))
})

it('resumes only the current chat eligibility request and never overrides a cancellation', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-session-fixture-'))
  const accountId = '1000000001'
  const sessionId = 'fixture-chat'
  const id = 'b997d88d-88c1-408f-abe2-09fca30558eb'
  const key = createHash('sha256').update(JSON.stringify([accountId, sessionId])).digest('hex')
  const folder = join(fixture.userData, 'sprix-market-drafts')
  await mkdir(folder)
  const path = join(folder, key + '.eligibility.json')
  await writeFile(path, JSON.stringify({ id, expiresAt: Date.now() + 60_000 }))
  await writeFile(join(fixture.userData, 'sprix-test-chat-account'), accountId)
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  let status = 'NOT_OPEN'
  const fetch = vi.fn(async (url: URL) => url.pathname === '/api/auth/me'
    ? Response.json({ id: accountId }) : Response.json({ status, identityVerified: status === 'OPEN' }))
  vi.stubGlobal('fetch', fetch)
  const client = createMarketClient()
  await expect(client.request('pendingChatEligibility', { sessionId: 'different-chat' })).resolves.toBeNull()
  await expect(client.request('pendingChatEligibility', { sessionId })).resolves.toEqual({ id, accountId })
  await expect(client.request('resumeChatEligibility', { sessionId, id: 'different-request' })).resolves.toBeNull()
  expect(fetch).not.toHaveBeenCalled()
  await expect(client.request('resumeChatEligibility', { sessionId, id })).resolves.toBeNull()
  await expect(client.request('cancelChatEligibility', { sessionId, id })).resolves.toBe(true)
  status = 'OPEN'
  await expect(client.request('resumeChatEligibility', { sessionId, id })).resolves.toBeNull()
  expect(await readFile(path + '.' + id + '.result', 'utf8')).toBe('cancelled')
  await rm(path + '.' + id + '.result')
  await expect(client.request('resumeChatEligibility', { sessionId, id })).resolves.toBe(true)
  expect(await readFile(path + '.' + id + '.result', 'utf8')).toBe('opened')
})

it('authorizes the desktop account separately and requires explicit replacement consent', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-grant-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const id = '1000000001'
  let approved = false
  vi.stubGlobal('fetch', async (url: URL) => {
    if (url.pathname === '/api/auth/me') return Response.json({ id, nickname: '闪电AI 用户', phone: '13800005678' })
    if (url.pathname === '/api/auth/oauth/session') return Response.json({ replacementRequired: true, confirmationToken: 'preview' })
    if (url.pathname === '/api/auth/oauth/confirm') {
      approved = true
      return Response.json({ approved })
    }
    throw new Error(url.pathname)
  })
  fixture.legacyAgent.mockImplementation(async (action, accountId) => {
    expect(accountId).toBe(id)
    if (action === 'begin') return { loginId: 'test', loginUrl: 'https://a2a-test.shandian.work/oauth/connect/device/TEST-CODE' }
    return { authorized: true, userId: approved ? id : 'different' }
  })
  const client = createMarketClient()
  const { previewId, nickname } = await client.request('agentPreview', {})
  expect(nickname).toBe('闪电AI用户0001')
  await expect(client.request('agentApprove', { previewId })).rejects.toThrow('请确认是否替换')
  expect(approved).toBe(false)
  await expect(client.request('agentApprove', { previewId, replace: 'yes' })).resolves.toEqual({ authorized: true })
  expect(fixture.legacyAgent).toHaveBeenCalledWith('finish', id, 'test')
})

it('returns only the SMS retry interval and rejects missing provider receipts', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-sms-'))
  const client = createMarketClient()
  const fetch = vi.fn(async (url: URL) => {
    expect(url.pathname).toBe('/api/auth/sms/send')
    return Response.json({ resendAfter: 60, debugCode: '123456' })
  })
  vi.stubGlobal('fetch', fetch)
  const phone = '13000000000'
  await expect(client.request('sms', { phone })).resolves.toEqual({ resendAfter: 60 })
  fetch.mockResolvedValueOnce(Response.json({}))
  await expect(client.request('sms', { phone })).rejects.toThrow('未确认')
})

it('rechecks provider, price, identity and eligibility before server writes', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-order-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const accountId = '1000000001'
  const id = '11111111-1111-4111-8111-111111111111'
  const listingId = '22222222-2222-4222-8222-222222222222'
  const plan = { code: 'A', amountCny: 5, points: 500 }
  const options = { plans: [plan], paymentProviders: [{ provider: 'alipay', available: true }], testRechargeEnabled: false }
  const order = { ...plan, planCode: plan.code, provider: 'ALIPAY_FACE_TO_FACE_V1', id, status: 'PENDING' }
  const listing = { id: listingId, remaining: 1, rewardCny: 2, title: '测试', match: { status: 'UNAVAILABLE' } }
  const writes: string[] = []
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    if (init.method === 'POST') writes.push(url.pathname)
    switch (url.pathname) {
      case '/api/auth/me': return Response.json({ id: accountId })
      case '/api/wallet/recharge-orders/options': return Response.json(options)
      case '/api/wallet/recharge-orders':
        expect(JSON.parse(String(init.body))).toEqual({ planCode: 'A', paymentProvider: 'alipay' })
        return Response.json(order)
      case '/api/wallet/recharge-orders/' + id + '/refresh': return Response.json({ ...order, status: 'PAID' })
      case '/api/wallet/recharge':
        expect(JSON.parse(String(init.body))).toEqual({ points: 500 })
        return Response.json({ points: 700 })
      case '/api/task-market/listings/' + listingId: return Response.json(listing)
      case '/api/task-market/claims': return Response.json({ id, listingId, status: 'WAITING' })
      case '/api/task-market/claims/' + id + '/cancel': return Response.json({ id, status: 'CANCELLED' })
      default: throw new Error(url.pathname)
    }
  })
  const client = createMarketClient()
  const purchase = { accountId, provider: 'alipay', planCode: 'A', amount: '5', points: '500', confirmed: 'yes' }
  const task = { accountId, id: listingId, confirmed: 'yes', reward: '2', title: '测试' }
  await expect(client.request('claim', task)).rejects.toThrow('变化')
  await expect(client.request('createRecharge', { ...purchase, amount: '1' })).rejects.toThrow('变更')
  await expect(client.request('createRecharge', { ...purchase, accountId: 'other' })).rejects.toThrow('变更')
  await expect(client.request('testRecharge', purchase)).rejects.toThrow('不可用')
  expect(writes).toEqual([])
  await expect(client.request('createRecharge', purchase)).resolves.toEqual(order)
  await expect(client.request('refreshRecharge', { accountId, id })).resolves.toMatchObject({ status: 'PAID' })
  options.testRechargeEnabled = true
  await expect(client.request('testRecharge', purchase)).resolves.toEqual({ points: 700 })
  listing.match.status = 'ELIGIBLE'
  await expect(client.request('claim', task)).resolves.toMatchObject({ status: 'WAITING' })
  await expect(client.request('cancelClaim', { accountId, id, confirmed: 'yes' })).resolves.toMatchObject({ status: 'CANCELLED' })
  expect(writes).toHaveLength(5)
})

it('previews bounded video and CSV responses and rejects mislabeled or oversized downloads', async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'sprix-preview-'))
  await writeFile(join(fixture.userData, 'sprix-test-session.bin'), JSON.stringify({
    accessToken: 'fixture', refreshToken: 'fixture-refresh', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  }))
  const path = '/api/tasks/12345678-1234-1234-1234-123456789abc/artifacts/12345678-1234-1234-1234-123456789aaa'
  const accountId = '1000000001'
  let body = '0000ftypisom'
  let size = 12
  vi.stubGlobal('fetch', async (url: URL) => url.pathname === '/api/auth/me' ? Response.json({ id: accountId })
    : new Response(body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) } }))
  const preview = createMarketClient().request
  const input = { path, accountId, fileName: '成片.mp4' }
  await expect(preview('taskFilePreview', input)).resolves.toMatchObject({ mediaType: 'video/mp4' })
  size = 9 * 1024 * 1024
  await expect(preview('taskFilePreview', input)).rejects.toThrow()
  body = '名称,数量'
  size = Buffer.byteLength(body)
  await expect(preview('taskFilePreview', input)).rejects.toThrow()
  await expect(preview('taskFilePreview', { ...input, fileName: '明细.csv' })).resolves.toMatchObject({ mediaType: 'text/csv' })
})
