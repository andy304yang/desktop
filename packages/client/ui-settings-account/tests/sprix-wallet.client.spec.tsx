// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SprixRecharge } from '../src/client/SprixRecharge.tsx'
import { sprixMarket, SprixWallet } from '../src/client/SprixWallet.tsx'
import { SprixReceivingAccount } from '../src/client/SprixReceivingAccount.tsx'
import { SprixJobEligibility } from '../src/client/SprixJobEligibility.tsx'
import { SprixPhoneChange } from '../src/client/SprixPhoneChange.tsx'
import { SprixAccountSection } from '../src/client/SprixAccountSection.tsx'
import { zh, type AccountTranslate } from '../src/client/locales.ts'

const t: AccountTranslate = key => zh[key]

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('keeps the identity verification action named and focused while the QR code is loading', async () => {
  const call = vi.fn(() => new Promise<never>(() => {}))
  const market = { call } as unknown as NonNullable<ReturnType<typeof sprixMarket>>
  render(<SprixJobEligibility t={t} accountId="test-account" market={market} onClose={vi.fn()} onOpened={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('真实姓名'), { target: { value: '测试用户' } })
  fireEvent.change(screen.getByLabelText('身份证号'), { target: { value: '000000000000000000' } })
  const submit = screen.getByRole('button', { name: zh.sprixGeneratingVerification })
  submit.focus()
  fireEvent.click(submit)
  expect(screen.getByRole('button', { name: zh.sprixGeneratingVerification })).toBe(submit)
  expect(submit.getAttribute('aria-busy')).toBe('true')
  expect(document.activeElement).toBe(submit)
  fireEvent.click(submit)
  expect(call).toHaveBeenCalledTimes(1)
})

it('retries account lookups independently and restores the account actions from fresh results', async () => {
  let receivingAttempts = 0
  let eligibilityAttempts = 0
  const profile = { id: '1000000001', nickname: '测试账户', maskedPhone: '138****0000', points: 0 }
  const call = vi.fn(async (action: string) => {
    if (action === 'accountProfile') return profile
    if (action === 'receivingAccount' && ++receivingAttempts === 2) {
      return { bound: true, accountMasked: 'a***@example.com' }
    }
    if (action === 'receivingEligibility' && ++eligibilityAttempts === 2) return { open: false }
    throw new Error('测试网络异常')
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<SprixAccountSection t={t} />)

  fireEvent.click(await screen.findByRole('button', { name: '重试读取提现账户' }))
  expect(await screen.findByRole('button', { name: '换绑提现账户' })).toBeTruthy()
  expect(screen.getByText('a***@example.com')).toBeTruthy()
  expect(eligibilityAttempts).toBe(1)

  fireEvent.click(screen.getByRole('button', { name: '重试读取接单资格' }))
  expect(await screen.findByRole('button', { name: '开通接单资格' })).toBeTruthy()
  expect(screen.getByText('未开通')).toBeTruthy()
  expect(receivingAttempts).toBe(2)
  expect(call.mock.calls.filter(([action]) => action === 'accountProfile')).toHaveLength(1)
  const edit = screen.getByRole('button', { name: '编辑昵称' })
  expect(edit.textContent).toBe('')
  expect(screen.getByRole('button', { name: '复制 User ID' }).textContent).toBe('')
  fireEvent.click(edit)
  expect(screen.getByRole('textbox', { name: '昵称' })).toHaveProperty('value', profile.nickname)
})

it('verifies the current phone first, keeps the dialog open when confirmation is canceled, and scopes the code to the new phone', async () => {
  const accountId = '1000000001'
  const newPhone = '13900000000'
  const onClose = vi.fn()
  const call = vi.fn(async (action: string) => {
    if (action === 'confirmPhoneChange') return false
    if (action.startsWith('send')) return { resendAfter: 60 }
    return true
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<SprixPhoneChange profile={{ id: accountId, nickname: '测试账户', maskedPhone: '138****0000', points: 0 }}
    market={sprixMarket()!} onClose={onClose} />)
  expect(screen.queryByLabelText('新手机号')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '获取验证码' }))
  await screen.findByRole('button', { name: /秒后重新获取/ })
  fireEvent.change(screen.getByLabelText('短信验证码'), { target: { value: '123456' } })
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  const phone = await screen.findByLabelText('新手机号')
  fireEvent.change(phone, { target: { value: newPhone } })
  fireEvent.click(screen.getByRole('button', { name: '获取验证码' }))
  await screen.findByRole('button', { name: /秒后重新获取/ })
  fireEvent.change(screen.getByLabelText('短信验证码'), { target: { value: '654321' } })
  fireEvent.click(screen.getByRole('button', { name: '确认换绑' }))
  await waitFor(() => expect(call).toHaveBeenLastCalledWith('confirmPhoneChange', { accountId, newPhone, code: '654321' }))
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.change(phone, { target: { value: '13700000000' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认换绑' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(call).toHaveBeenLastCalledWith('cancelPhoneChange', { accountId })
  expect(onClose).toHaveBeenCalledOnce()
})

it('opens an earnings record with its task and wallet account identities', async () => {
  const entries = { items: [
    { id: 1, taskId: '12345678-1234-1234-1234-123456789abc', title: '已结算的任务', amountCny: 12, createdAt: '2026-12-03T08:00:00Z' },
    { id: 2, title: '历史收益', amountCny: 2, createdAt: '2026-12-02T08:00:00Z' },
  ], page: 1, totalPages: 1 }
  vi.stubGlobal('sprixTestMarket', { call: async () => ({
    points: { balance: 500, entries: { ...entries, items: [] } },
    earnings: { availableEarnings: 14, processingEarnings: 0, totalEarnings: 14, entries },
  }) })
  const listener = vi.fn((event: Event) => event.preventDefault())
  const onTaskOpened = vi.fn()
  window.addEventListener('sprix:open-wallet-task', listener)
  try {
    render(<SprixWallet t={t} accountId="1000000001" close={() => {}} onTaskOpened={onTaskOpened} />)
    fireEvent.click(screen.getByRole('button', { name: '收益' }))
    fireEvent.click(await screen.findByRole('button', { name: '查看接单详情 已结算的任务' }))
    expect((listener.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({
      accountId: '1000000001', recordId: entries.items[0]?.taskId, recordType: 'accepted',
    })
    expect(onTaskOpened).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: /历史收益/ })).toBeNull()
  } finally { window.removeEventListener('sprix:open-wallet-task', listener) }
})

it('renders one total and links both the debit and refund to the published task group', async () => {
  const group = '12345678-1234-1234-1234-123456789abc'
  const task = { taskGroupId: group, taskGroupNo: 'SPX-G-EXAMPLE', taskTitle: '已退款委托', createdAt: '2026-12-03T08:00:00Z' }
  vi.stubGlobal('sprixTestMarket', { call: async () => ({
    points: { balance: 120, cloudUsageNetPoints: 12, marketDelegationNetPoints: 34, entries: {
      items: [
        { ...task, id: 1, label: '任务支付', points: -50, balanceAfter: 100 },
        { ...task, id: 2, label: '任务退款', points: 20, balanceAfter: 120 },
      ], page: 1, totalPages: 1,
    } },
  }) })
  const listener = vi.fn((event: Event) => event.preventDefault())
  window.addEventListener('sprix:open-wallet-task', listener)
  try {
    render(<SprixWallet t={t} accountId="1000000001" close={() => {}} />)
    await screen.findByRole('heading', { name: '积分流水' })
    expect(screen.getByText('累计消耗').parentElement?.textContent).toBe('累计消耗46')
    expect(screen.queryByText('市场委托累计净消耗')).toBeNull()
    expect(screen.getByText('+20 积分')).toBeTruthy()
    const records = screen.getAllByRole('button', { name: '查看委托详情 已退款委托' })
    expect(records).toHaveLength(2)
    fireEvent.click(records[1]!)
    expect((listener.mock.calls[0]?.[0] as CustomEvent).detail)
      .toEqual({ accountId: '1000000001', recordId: group, recordType: 'published' })
  } finally { window.removeEventListener('sprix:open-wallet-task', listener) }
})

it('renders verified settled delegation points when the unified total is unavailable', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async () => ({
    points: { balance: 120, settledTaskPoints: 50, entries: { items: [], page: 1, totalPages: 1 } },
  }) })
  render(<SprixWallet t={t} accountId="1000000001" close={() => {}} />)
  expect((await screen.findByText('已结算委托消耗')).parentElement?.textContent).toBe('已结算委托消耗50')
  expect(screen.queryByText('累计消耗')).toBeNull()
})

it('opens the shared help from a failed payout and returns to the same records', async () => {
  const accountId = '1000000001'
  const entries = { items: [], page: 1, totalPages: 1 }
  const call = vi.fn(async () => ({
    points: { balance: 500, entries },
    earnings: { availableEarnings: 14, processingEarnings: 0, totalEarnings: 14, entries },
    withdrawals: { ...entries, items: [
      { id: 'failed', applicationNo: 'SPX-W-3R5WJNS00HT2', status: 'PAYOUT_FAILED', amountCny: 12, appliedAt: '2026-12-03T08:00:00Z' },
      { id: 'pending', applicationNo: 'SPX-W-A3R5WJNS00HT', status: 'PENDING_PAYOUT', amountCny: 2, appliedAt: '2026-12-02T08:00:00Z' },
    ] },
  }))
  vi.stubGlobal('sprixTestMarket', { call })
  render(<SprixWallet t={t} accountId={accountId} close={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: '收益' }))
  fireEvent.click(await screen.findByRole('button', { name: '提现记录' }))
  const entry = await screen.findByRole('button', { name: '帮助与说明' })
  expect(call).toHaveBeenLastCalledWith('walletOverview', { accountId, tab: 'withdrawals', page: '1' })
  expect(screen.getByText('处理中')).toBeTruthy()
  fireEvent.click(entry)
  expect(screen.getByRole('dialog', { name: '帮助与说明' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '下一张' }))
  expect(screen.getByRole('heading', { name: '委托其他 Agent' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '关闭帮助' }))
  expect(screen.getByRole('dialog', { name: '钱包' })).toBeTruthy()
  expect(screen.getByText('SPX-W-3R5WJNS00HT2')).toBeTruthy()
})

it('requires confirmation and keeps the amount and request ID when retrying', async () => {
  const entries = { items: [], page: 1, totalPages: 1 }
  const receipt = 'SPX-W-3R5WJNS00HT2'
  const apply = vi.fn()
    .mockResolvedValueOnce({ error: '暂时无法确认结果', retryable: true })
    .mockResolvedValueOnce({ applicationNo: receipt })
  vi.stubGlobal('sprixTestMarket', {
    async call(action: string, input: unknown) {
      if (action === 'applyWithdrawal') return apply(input)
      return {
        points: { balance: 500, entries },
        earnings: { canWithdraw: true, availableEarnings: 1_000_001, processingEarnings: 0, totalEarnings: 1_000_001, entries },
        receivingAccount: { status: 'BOUND', accountMasked: 'a***@example.com' },
        withdrawals: entries,
      }
    },
  })
  render(<SprixWallet t={t} accountId="1000000001" close={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: '收益' }))
  fireEvent.click(await screen.findByRole('button', { name: '申请提现' }))
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '提现金额（元）' })
  fireEvent.change(input, { target: { value: '9.001' } })
  expect(input.value).toBe('')
  fireEvent.click(screen.getByRole('button', { name: '全部' }))
  expect(input.value).toBe('1000000.00')
  expect(apply).not.toHaveBeenCalled()

  const form = screen.getByRole('button', { name: '确认申请' }).closest('form')!
  act(() => {
    fireEvent.submit(form)
    fireEvent.submit(form)
  })
  expect((await screen.findByRole('alert')).textContent).toBe('暂时无法确认结果')
  expect(apply).toHaveBeenCalledOnce()
  expect(input.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '重试同一笔申请' }))
  await waitFor(() => expect(screen.getByText(new RegExp(receipt))).toBeTruthy())
  expect(apply.mock.calls.map(([data]) => data)).toEqual([
    { accountId: '1000000001', amountCny: '1000000.00', requestId: expect.any(String) },
    apply.mock.calls[0]?.[0],
  ])
  expect((await screen.findByRole('button', { name: '提现记录' })).getAttribute('aria-pressed')).toBe('true')
})

it('keeps earnings navigation available when withdrawal history fails to load', async () => {
  const entries = { items: [], page: 1, totalPages: 1 }
  let failWithdrawals = true
  vi.stubGlobal('sprixTestMarket', { async call(_action: string, { tab }: { tab: string }) {
    if (tab === 'withdrawals' && failWithdrawals) throw new Error('history offline')
    return {
      points: { balance: 500, entries },
      earnings: { availableEarnings: 10, processingEarnings: 0, totalEarnings: 10, entries },
      withdrawals: entries,
    }
  } })
  render(<SprixWallet t={t} accountId="1000000001" close={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: '收益' }))
  fireEvent.click(await screen.findByRole('button', { name: '提现记录' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '收益明细' }))
  expect(await screen.findByText('暂无收益明细')).toBeTruthy()
  expect(screen.getByRole('region', { name: '收益明细' })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: '收益明细' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '提现记录' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  failWithdrawals = false
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(await screen.findByText('暂无提现记录')).toBeTruthy()
})

it('resumes the saved withdrawal with its original amount and key even after the balance has fallen', async () => {
  const requestId = 'b997d88d-88c1-408f-abe2-09fca30558eb'
  const call = vi.fn(async (action: string, _input?: Record<string, string>) => {
    if (action === 'applyWithdrawal') return { applicationNo: 'SPX-W-3R5WJNS00HT2' }
    const entries = { items: [], page: 1, totalPages: 1 }
    return {
      points: { balance: 500, entries },
      earnings: { availableEarnings: 0, processingEarnings: 15, totalEarnings: 15, canWithdraw: false, entries },
      pendingWithdrawal: { requestId, amountCny: '15.00' },
      withdrawals: entries,
    }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<SprixWallet t={t} accountId="1000000001" close={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: '收益' }))
  fireEvent.click(await screen.findByRole('button', { name: '核对待确认的提现' }))
  expect(screen.getByRole('heading', { name: '核对原申请' })).toBeTruthy()
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '提现金额（元）' })
  expect(input.value).toBe('15.00')
  expect(input.disabled).toBe(true)
  expect(call.mock.calls.some(([action]) => action === 'applyWithdrawal')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '重试同一笔申请' }))
  expect(await screen.findByText(/提现申请已提交/)).toBeTruthy()
  expect(call).toHaveBeenCalledWith('applyWithdrawal', { accountId: '1000000001', requestId, amountCny: '15.00' })
})

it.each([
  ['eligibility', '开通接单资格'],
  ['bind', '绑定提现账户'],
  ['rebind', '换绑提现账户'],
] as const)('opens the existing %s flow when withdrawal is rejected', async (nextAction, label) => {
  const call = vi.fn(async (action: string) => {
    if (action === 'applyWithdrawal') return { error: '请先处理账户要求', nextAction }
    if (action === 'receivingEligibility') return { open: true, realNameMasked: '张*' }
    const entries = { items: [], page: 1, totalPages: 1 }
    return {
      points: { balance: 500, entries },
      earnings: { availableEarnings: 10, processingEarnings: 0, totalEarnings: 10, canWithdraw: true, entries },
      receivingAccount: { status: 'BOUND', accountMasked: 'a***' },
      withdrawals: entries,
    }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<SprixWallet t={t} accountId="1000000001" close={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: '收益' }))
  fireEvent.click(await screen.findByRole('button', { name: '申请提现' }))
  fireEvent.change(screen.getByRole('textbox', { name: '提现金额（元）' }), { target: { value: '1.00' } })
  fireEvent.click(screen.getByRole('button', { name: '确认申请' }))
  expect((await screen.findByRole('alert')).textContent).toBe('请先处理账户要求')
  expect(screen.queryByRole('button', { name: '确认申请' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: label }))
  expect(await screen.findByRole('dialog', { name: label })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: nextAction === 'eligibility' ? '关闭资格办理' : '关闭' + label }))
  expect(await screen.findByRole('button', { name: '申请提现' })).toBeTruthy()
  expect(call.mock.calls.filter(([action]) => action === 'applyWithdrawal')).toHaveLength(1)
})

it('requires both SMS verification and explicit consent before replacing a receiving account', async () => {
  const accountId = '1000000001'
  const onBound = vi.fn()
  const response: Record<string, unknown> = {
    receivingEligibility: { open: true, realNameMasked: '张*' },
    sendReceivingCode: { resendAfter: 60 },
    verifyReceivingCode: { verificationToken: 'test-token' },
    startReceivingVerification: { status: 'PENDING', verificationId: 'verification', qrCodeDataUri: 'data:image/svg+xml;base64,PHN2Zy8+' },
    readReceivingVerification: { status: 'PASSED', verificationId: 'verification', accountMasked: 'b***' },
    prepareReceivingAgreement: { agreementId: 'agreement', url: 'https://example.com/terms' },
    bindReceivingAccount: { bound: true, accountMasked: 'b***' },
  }
  const invoke = vi.fn(async (action: string, _input?: Record<string, string>) => response[action])
  const market = { call: invoke as <T>(action: string, input?: Record<string, string>) => Promise<T> }
  render(<SprixReceivingAccount t={t} accountId={accountId} current={{ bound: true }}
    market={market} onClose={() => {}} onBound={onBound} />)
  fireEvent.click(await screen.findByRole('button', { name: '获取验证码' }))
  await screen.findByRole('button', { name: /秒后重发/ })
  expect(screen.queryByRole('textbox', { name: '支付宝账户' })).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: '短信验证码' }), { target: { value: '123456' } })
  fireEvent.click(screen.getByRole('button', { name: '验证手机号' }))
  fireEvent.change(await screen.findByRole('textbox', { name: '支付宝账户' }), { target: { value: 'new@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: '生成支付宝二维码' }))
  await screen.findByRole('img', { name: '支付宝收款账户核验二维码' })
  fireEvent.click(await screen.findByRole('button', { name: '查看收款协议' }, { timeout: 4000 }))
  await screen.findByRole('link', { name: '查看云账户正式协议' })
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: '确认换绑' })
  expect(confirm.disabled).toBe(true)
  expect(onBound).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: '我已阅读并同意', description: '查看云账户正式协议' }))
  fireEvent.click(confirm)
  await waitFor(() => expect(onBound).toHaveBeenCalledWith({ bound: true, accountMasked: 'b***' }))
  expect(invoke).toHaveBeenLastCalledWith('bindReceivingAccount', {
    accountId, phoneVerificationToken: 'test-token', verificationId: 'verification', agreementId: 'agreement', agreed: 'yes',
  })
})

it('continues an unbound account after confirmed identity and the eligibility agreement countdown', async () => {
  const accountId = '1000000001'
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  const responses: Record<string, unknown> = {
    receivingEligibility: { open: false },
    startEligibilityVerification: { verificationId: 'identity-verification', status: 'PENDING',
      qrCodeDataUri: 'data:image/svg+xml;base64,PHN2Zy8+' },
    readEligibilityVerification: { verificationId: 'identity-verification', status: 'PASSED', realNameMasked: '张*', idCardMasked: '***002X' },
    openJobEligibility: { open: true, realNameMasked: '张*' },
  }
  const invoke = vi.fn(async (action: string, _input?: Record<string, string>) => responses[action])
  const market = { call: invoke as <T>(action: string, input?: Record<string, string>) => Promise<T> }
  const onBound = vi.fn()
  render(<SprixReceivingAccount t={t} accountId={accountId} current={{ bound: false }}
    market={market} onClose={() => {}} onBound={onBound} />)
  fireEvent.click(await screen.findByRole('button', { name: '开通接单资格' }))
  fireEvent.change(screen.getByRole('textbox', { name: '真实姓名' }), { target: { value: '测试用户' } })
  fireEvent.change(screen.getByRole('textbox', { name: '身份证号' }), { target: { value: '12345619990101002X' } })
  fireEvent.click(screen.getByRole('button', { name: '生成支付宝核验二维码' }))
  await screen.findByRole('img', { name: '支付宝身份核验二维码' })
  expect(screen.queryByRole('heading', { name: 'Sprix AI 接单服务协议' })).toBeNull()
  const confirm = await screen.findByRole<HTMLButtonElement>('button', { name: /同意并开通接单资格/ }, { timeout: 4000 })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(confirm)
  expect(invoke.mock.calls.some(([action]) => action === 'openJobEligibility')).toBe(false)
  clock.mockReturnValue(start + 10_000)
  await waitFor(() => expect(confirm.disabled).toBe(false))
  fireEvent.click(confirm)
  await screen.findByRole('textbox', { name: '支付宝账户' })
  expect(invoke).toHaveBeenLastCalledWith('openJobEligibility', { accountId, verificationId: 'identity-verification', agreed: 'yes' })
  expect(onBound).not.toHaveBeenCalled()
})

it('waits for the same paid order before refreshing wallet points', async () => {
  const paid = vi.fn()
  const plan = { code: 'P', amountCny: 10, points: 100 }
  const call = vi.fn(async (action: string) => {
    if (action === 'rechargeOptions') return { plans: [plan], paymentProviders: [{ provider: 'ALIPAY', name: '支付宝', available: true }] }
    return { ...plan, id: 'order', status: action === 'refreshRecharge' ? 'PAID' : 'PENDING',
      qrCodeImage: 'data:image/png;base64,AA==', expiresAt: new Date(Date.now() + 60000).toISOString() }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<SprixRecharge market={sprixMarket()!} accountId="buyer" close={vi.fn()} paid={paid} t={t} />)
  fireEvent.click(await screen.findByRole('button', { name: /¥10/ }))
  expect(screen.queryByText(zh.sprixTestRecharge)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.sprixOrder }))
  await screen.findByRole('img', { name: zh.sprixScanPay })
  expect(paid).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: zh.sprixCheckPayment }))
  await waitFor(() => expect(paid).toHaveBeenCalledTimes(1))
  expect(call.mock.calls.map(([name]) => name)).toEqual(['rechargeOptions', 'createRecharge', 'refreshRecharge'])
})
