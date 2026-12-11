// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocalCliSection, type LocalCliBridge } from '../src/client/LocalCliSection.tsx'

afterEach(cleanup)

it('checks both CLI choices and connects Codex from Settings', async () => {
  const bridge: LocalCliBridge = {
    status: vi.fn(async provider => provider === 'codex' ? 'signed-out' : 'missing'),
    connect: vi.fn(async () => ({ ok: true as const })),
    cancel: vi.fn(async () => {}),
    onProgress: vi.fn(() => () => {}),
  }
  render(<LocalCliSection bridge={bridge} />)
  await screen.findByText('已安装，待登录')
  fireEvent.click(screen.getByRole('radio', { name: 'WorkBuddy' }))
  await screen.findByText('未检测到 CLI')
  expect(screen.getByRole('link', { name: '官方安装指南' }).getAttribute('href')).toBe('https://www.workbuddy.cn/docs/cli/installation')
  fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
  fireEvent.click(await screen.findByRole('button', { name: '连接 Codex' }))
  await screen.findByText('已连接 ChatGPT')
  expect(bridge.connect).toHaveBeenCalledWith('codex')
})
