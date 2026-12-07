import { afterEach, expect, it, vi } from 'vitest'
import { createExternalBotConnection } from '../src/sprix-external-bot.ts'

const source = 'http://a2a-test.shandian.work/downloads/sprix-agent-installer.zip'
const expected = source.replace(/^http:/, 'https:')
const header = { headers: { 'content-type': 'text/plain; charset=utf-8' } }

afterEach(() => { vi.unstubAllGlobals() })

it('uses the published test prompt, sends it only as a Codex draft, and opens WorkBuddy without a prompt', async () => {
  const fetch = vi.fn(async (_url: URL) => new Response('请使用 [' + source + '](' + source + ') 安装。', header))
  vi.stubGlobal('fetch', fetch)
  const launch = vi.fn(async (_url: string) => {})
  const connection = createExternalBotConnection(() => 'Installed app', launch)
  const text = await connection.instruction()
  expect(text).toBe('请使用 [' + expected + '](' + expected + ') 安装。')
  expect(launch).not.toHaveBeenCalled()
  expect(await connection.open('codex')).toBe('prefill-requested')
  const codex = new URL(launch.mock.calls[0]![0])
  expect(codex.href.split('?')[0]).toBe('codex://threads/new')
  expect([...codex.searchParams]).toEqual([['prompt', text]])
  expect(await connection.open('workbuddy')).toBe('open-requested')
  expect(launch).toHaveBeenLastCalledWith('workbuddy://home')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('reports missing handlers and rejects a prompt with unexpected installer links before launching', async () => {
  const fetch = vi.fn(async () => new Response('请安装 https://example.com/downloads/sprix-agent-installer.zip', header))
  vi.stubGlobal('fetch', fetch)
  const launch = vi.fn(async (_url: string) => {})
  const missing = createExternalBotConnection(() => '', launch)
  await expect(missing.open('workbuddy')).rejects.toThrow('找不到可打开的 WorkBuddy')
  await expect(missing.open('anything')).rejects.toThrow('类型无效')
  expect(fetch).not.toHaveBeenCalled()
  const installed = createExternalBotConnection(() => 'Installed app', launch)
  await expect(installed.open('codex')).rejects.toThrow('无法核验')
  expect(launch).not.toHaveBeenCalled()
})
