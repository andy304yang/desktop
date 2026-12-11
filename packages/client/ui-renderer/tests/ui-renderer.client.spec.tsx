// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '../src/client/registry.ts'
import type { SlotScopeAdapter, StandardSourceBinding } from '../src/client/index.ts'
import { apply as nodeApply } from '@deepseek-ai/dsh-client-ui-renderer'
import * as UiRenderer from '../src/client/index.ts'

const mounted: (() => void)[] = []

afterEach(() => {
  act(() => { for (const unmount of mounted.splice(0)) unmount() })
  vi.restoreAllMocks()
  cleanup()
  document.body.innerHTML = ''
})

const stabilize = async (fn: () => void | Promise<void>): Promise<void> => {
  await act(async () => { await fn() })
}

async function bench(withSession = true) {
  const ctx = new Context()
  const fiber = ctx.plugin({ inject: [...UiRenderer.inject], apply: UiRenderer.apply })
  await fiber.await()
  const slots = ctx.get('slots') as SlotRegistry
  const absentBinding: StandardSourceBinding = {
    key: undefined,
    hooks: {},
    keyedHooks: {},
    props: {},
  }
  const current = {
    getSnapshot: () => absentBinding,
    subscribe: () => () => {},
  }
  const adapter: SlotScopeAdapter = {
    current,
    bindingSource: () => current,
  }
  if (withSession) slots.installScope('session', adapter)
  return { ctx, slots, fiber, adapter }
}

function container(): HTMLElement {
  const el = document.createElement('div')
  document.body.append(el)
  return el
}

describe('UI renderer plugin', () => {
  it('provides no host-side behavior', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })

  it('installs the renderer and mounts the assembled application', async () => {
    const { ctx, slots } = await bench()
    slots.register({ name: 'root' }, () => <div data-testid="root-probe" />)
    const renderer = ctx.get('uiRenderer')
    expect(renderer).toBeDefined()
    const el = container()
    act(() => { mounted.push(renderer!.mount(el)) })
    expect(el.querySelector('[data-testid="root-probe"]')).toBeTruthy()
  })

  it('hydrates the boot page before switching to the assembled application', async () => {
    const { ctx, slots } = await bench()
    slots.register({ name: 'root' }, () => <div data-testid="root-probe" />)
    const el = container()
    el.innerHTML = '<div class="boot" data-dsh-boot=""><div><div class="spinner" data-dsh-boot-spinner="" style="--dsh-boot-arc: 180deg"></div><div>Loading plugins…</div></div></div>'
    const boot = el.firstElementChild
    const observer = new MutationObserver(() => {})
    observer.observe(el, { childList: true, subtree: true })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    act(() => { mounted.push(ctx.get('uiRenderer')!.mount(el)) })

    const records = observer.takeRecords()
    observer.disconnect()
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
    expect(el.querySelector('[data-testid="root-probe"]')).toBeTruthy()
    expect(records.some(record => record.target === boot)).toBe(false)
  })

  it('returns an unmount disposer', async () => {
    const { ctx, slots } = await bench()
    slots.register({ name: 'root' }, () => <div data-testid="root-probe" />)
    const el = container()
    let unmount: () => void = () => {}
    act(() => { unmount = ctx.get('uiRenderer')!.mount(el) })
    act(() => { unmount() })
    expect(el.querySelector('[data-testid="root-probe"]')).toBeNull()
  })

  it('mounts the replacement layout after a development registration gap', async () => {
    const { ctx, slots } = await bench()
    const unregister = slots.register({ name: 'root' }, () => <div data-testid="original-layout" />)
    const el = container()
    act(() => { mounted.push(ctx.get('uiRenderer')!.mount(el)) })
    expect(el.querySelector('[data-testid="original-layout"]')).toBeTruthy()

    await stabilize(() => { unregister() })
    expect(el.querySelector('[data-slot="root"][aria-busy="true"]')).toBeTruthy()
    await stabilize(() => { slots.register({ name: 'root' }, () => <div data-testid="new-layout" />) })
    expect(el.querySelector('[data-testid="new-layout"]')).toBeTruthy()
    expect(el.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('waits for the session adapter when the replacement layout arrives first', async () => {
    const { ctx, slots, adapter } = await bench(false)
    slots.register({ name: 'root' }, () => <button>Workspace</button>)
    const el = container()
    act(() => { mounted.push(ctx.get('uiRenderer')!.mount(el)) })
    const language = document.documentElement.lang
    const progress = el.querySelector('progress')
    try {
      for (const [lang, label] of [['zh-CN', '正在加载工作区…'], ['en-US', 'Loading workspace…']] as const) {
        await stabilize(() => { document.documentElement.lang = lang })
        expect(progress?.getAttribute('aria-label')).toBe(label)
      }
    } finally {
      await stabilize(() => { document.documentElement.lang = language })
    }
    await stabilize(() => { slots.installScope('session', adapter) })
    expect(el.querySelector('button')?.textContent).toBe('Workspace')
  })

  it('discards a waiting mount when its renderer is replaced again', async () => {
    const { ctx, slots } = await bench()
    const el = container()
    const renderer = ctx.get('uiRenderer')!
    act(() => { renderer.mount(el)() })
    await stabilize(() => { slots.register({ name: 'root' }, () => <button>Workspace</button>) })
    expect(el.childElementCount).toBe(0)
  })

  it('retracts the service and renderer with its fiber', async () => {
    const { ctx, slots, fiber } = await bench()
    await stabilize(() => fiber.dispose())
    expect(ctx.get('uiRenderer')).toBeUndefined()
    expect(() => slots.renderSlot('root', {})).toThrow('not installed')
  })
})
