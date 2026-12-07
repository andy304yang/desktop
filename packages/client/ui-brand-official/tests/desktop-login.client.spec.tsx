// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopLogin } from '../src/client/DesktopMarket.tsx'
import { marketSessionChanged } from '../src/client/MarketBridge.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each(['expired', 'signed-out'] as const)('returns to login on %s', async (reason) => {
  const unsubscribe = vi.fn()
  let ended: ((reason: 'expired' | 'signed-out') => void) | undefined
  const call = vi.fn((action: string) => action === 'session' ? Promise.resolve(true) : Promise.reject(new Error('offline')))
  vi.stubGlobal('sprixTestMarket', { call, onSessionExpired(listener: typeof ended) { ended = listener; return unsubscribe } })
  const changed = vi.fn()
  window.addEventListener(marketSessionChanged, changed)
  try {
    const view = render(<DesktopLogin />)
    expect(screen.getByText('正在核对登录状态…')).toBeTruthy()
    expect(screen.queryByPlaceholderText('请输入手机号')).toBeNull()
    await waitFor(() => expect(screen.queryByText('正在核对登录状态…')).toBeNull())
    expect(screen.queryByPlaceholderText('请输入手机号')).toBeNull()

    act(() => { ended?.(reason) })
    expect(Boolean(screen.queryByText('登录已失效，请重新登录。'))).toBe(reason === 'expired')
    expect(screen.getByPlaceholderText('请输入手机号')).toHaveProperty('value', '')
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
  render(<DesktopLogin />)
  fireEvent.change(await screen.findByPlaceholderText('请输入手机号'), { target: { value: '13800000000' } })
  fireEvent.change(screen.getByPlaceholderText('请输入 6 位验证码'), { target: { value: '123456' } })
  fireEvent.click(screen.getByLabelText(/我已阅读并同意/))
  fireEvent.click(screen.getByText('登录 →'))
  const invitation = await screen.findByPlaceholderText('请输入邀请码')
  expect(screen.queryByPlaceholderText('请输入 6 位验证码')).toBeNull()
  fireEvent.change(invitation, { target: { value: 'bad-invitation' } })
  fireEvent.click(screen.getByText('激活并进入'))
  await screen.findByText('邀请码无效，请检查后重试')
  fireEvent.change(invitation, { target: { value: 'fixture-invitation' } })
  fireEvent.click(screen.getByText('激活并进入'))
  await waitFor(() => expect(screen.queryByPlaceholderText('请输入邀请码')).toBeNull())
  expect(call.mock.calls.filter(([action]) => action === 'activate')).toEqual([
    ['activate', { invitationCode: 'bad-invitation' }],
    ['activate', { invitationCode: 'fixture-invitation' }],
  ])
})
