// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopLogin as Login } from '../src/client/DesktopMarket.tsx'
import { marketSessionChanged } from '../src/client/MarketBridge.ts'
import { taskFlowEn, taskFlowZh } from './task-flow-locale.client.ts'

function DesktopLogin({ t }: Pick<React.ComponentProps<typeof Login>, 't'>) {
  return <Login t={t} guide={{ open: false, show: vi.fn(), close: vi.fn() }} canAutoShow={() => false} />
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('uses the English locale for session recovery, sign-in, and activation', async () => {
  let sessionChecks = 0
  const call = vi.fn(async (action: string) => {
    if (action === 'session' && ++sessionChecks === 1) throw new Error('Offline')
    if (action === 'sessionNotice') return '手机号已换绑，请使用新手机号重新登录。'
    if (action === 'sms') return { resendAfter: 30 }
    if (action === 'login') return { status: 'activation-required' }
    if (action === 'activate') return { status: 'verification-required' }
    return false
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<DesktopLogin t={taskFlowEn} />)
  expect(screen.getByText('Checking sign-in status…')).toBeTruthy()
  await screen.findByText('Could not check sign-in status')
  expect(screen.getByText('Offline')).toBeTruthy()
  const retry = screen.getByText('Retry').closest('button')!
  retry.focus()
  fireEvent.click(retry)
  expect(retry.getAttribute('aria-busy')).toBe('true')
  expect(document.activeElement).toBe(retry)
  const phone = await screen.findByLabelText(/^Phone number/)
  const heading = screen.getByText('Sign in to 闪电AI', { selector: 'h1' })
  expect(heading.closest('dialog')?.getAttribute('aria-label')).toBe(heading.textContent)
  expect(document.activeElement).toBe(heading)
  expect(screen.getByText('Your phone number changed. Sign in again with your new number.')).toBeTruthy()
  expect(screen.getByText('Terms of Service', { selector: 'a' })).toBeTruthy()
  expect(screen.getByText('Privacy Policy', { selector: 'a' })).toBeTruthy()
  fireEvent.change(phone, { target: { value: '123' } })
  expect(screen.getByText('Enter a valid phone number')).toBeTruthy()
  fireEvent.change(phone, { target: { value: '13800000000' } })
  fireEvent.click(screen.getByText('Get code'))
  await screen.findByText('Code sent. Enter the latest code you received by SMS.')
  expect(screen.getByText(/^Resend in \d+s$/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('SMS verification code'), { target: { value: '123456' } })
  const agreement = screen.getByLabelText('I have read and agree to the')
  const agreementText = document.getElementById(agreement.getAttribute('aria-describedby')!)
  expect(agreementText?.textContent).toBe('Terms of Service and Privacy Policy')
  fireEvent.click(agreement)
  fireEvent.click(screen.getByText('Sign in'))
  const invitation = await screen.findByLabelText('Invitation code')
  expect(screen.getByText('Activate your 闪电AI account', { selector: 'h1' })).toBeTruthy()
  expect(screen.getByText('Back to sign in')).toBeTruthy()
  fireEvent.change(invitation, { target: { value: 'fixture-invitation' } })
  fireEvent.click(screen.getByText('Activate and continue'))
  await screen.findByText('Your activation session expired. Verify your phone number again.')
})

it.each(['expired', 'signed-out'] as const)('returns to login on %s', async (reason) => {
  const unsubscribe = vi.fn()
  let ended: ((reason: 'expired' | 'signed-out') => void) | undefined
  const call = vi.fn((action: string) => action === 'session' ? Promise.resolve(true) : Promise.reject(new Error('offline')))
  vi.stubGlobal('sprixTestMarket', { call, onSessionExpired(listener: typeof ended) { ended = listener; return unsubscribe } })
  const changed = vi.fn()
  window.addEventListener(marketSessionChanged, changed)
  try {
    const view = render(<DesktopLogin t={taskFlowZh} />)
    expect(screen.getByText('正在核对登录状态…')).toBeTruthy()
    expect(screen.queryByLabelText(/^手机号/)).toBeNull()
    await waitFor(() => expect(screen.queryByText('正在核对登录状态…')).toBeNull())
    expect(screen.queryByLabelText(/^手机号/)).toBeNull()

    act(() => { ended?.(reason) })
    expect(Boolean(screen.queryByText('登录已失效，请重新登录。'))).toBe(reason === 'expired')
    expect(screen.getByLabelText(/^手机号/)).toHaveProperty('value', '')
    expect(changed).toHaveBeenCalledOnce()
    view.unmount()
    expect(unsubscribe).toHaveBeenCalledOnce()
  } finally {
    window.removeEventListener(marketSessionChanged, changed)
  }
})

it('asks for an invitation after verifying the phone and signs in only after activation succeeds', async () => {
  const call = vi.fn(async (action: string, input?: Record<string, string>) => {
    if (action === 'session' || action === 'activationStatus') return false
    if (action === 'sessionNotice') return undefined
    if (action === 'login') return { status: 'activation-required' }
    if (input?.invitationCode === 'bad-invitation') throw new Error('邀请码无效，请检查后重试')
    return { status: 'signed-in' }
  })
  vi.stubGlobal('sprixTestMarket', { call })
  render(<DesktopLogin t={taskFlowZh} />)
  fireEvent.change(await screen.findByLabelText(/^手机号/), { target: { value: '13800000000' } })
  fireEvent.change(screen.getByLabelText('短信验证码'), { target: { value: '123456' } })
  fireEvent.click(screen.getByLabelText(/我已阅读并同意/))
  fireEvent.click(screen.getByText('登录'))
  const invitation = await screen.findByLabelText('邀请码')
  expect(screen.queryByLabelText('短信验证码')).toBeNull()
  fireEvent.change(invitation, { target: { value: 'bad-invitation' } })
  fireEvent.click(screen.getByText('激活并进入'))
  await screen.findByText('邀请码无效，请检查后重试')
  fireEvent.change(invitation, { target: { value: 'fixture-invitation' } })
  fireEvent.click(screen.getByText('激活并进入'))
  await waitFor(() => expect(screen.queryByLabelText('邀请码')).toBeNull())
  expect(call.mock.calls.filter(([action]) => action === 'activate')).toEqual([
    ['activate', { invitationCode: 'bad-invitation' }],
    ['activate', { invitationCode: 'fixture-invitation' }],
  ])
})

it('keeps the brand in the header and the sign-in fields accessible without duplicate labels', async () => {
  vi.stubGlobal('sprixTestMarket', { call: async () => false })
  render(<DesktopLogin t={taskFlowZh} />)
  await screen.findByText('登录闪电AI', { selector: 'h1' })
  expect(screen.getByText('闪电AI').closest('header')).toBeTruthy()
  expect(screen.getByLabelText('手机号')).toBe(screen.getByPlaceholderText('手机号'))
  expect(screen.getByLabelText('短信验证码')).toBe(screen.getByPlaceholderText('短信验证码'))
  expect(screen.getByText('登录').closest('button')).toHaveProperty('disabled', true)
})
