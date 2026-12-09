// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { SprixGuideCarousel } from '../src/SprixGuideCarousel.tsx'

afterEach(cleanup)

it('keeps keyboard navigation in the guide at both ends', () => {
  render(<SprixGuideCarousel />)
  const previous = screen.getByRole<HTMLButtonElement>('button', { name: '上一张' })
  const next = screen.getByRole<HTMLButtonElement>('button', { name: '下一张' })
  const press = (key: string) => {
    const focused = document.activeElement
    if (!focused) throw new Error('Guide has no active element')
    fireEvent.keyDown(focused, { key })
  }

  next.focus()
  press('ArrowRight')
  expect(screen.getByRole('heading', { name: 'Bot 如何协作' })).toBeTruthy()
  press('ArrowRight')
  expect(screen.getByRole('heading', { name: '配置你的 Bot' })).toBeTruthy()
  expect(next.disabled).toBe(true)
  expect(document.activeElement).toBe(previous)

  press('ArrowLeft')
  press('ArrowLeft')
  expect(screen.getByRole('heading', { name: '认识 Sprix AI' })).toBeTruthy()
  expect(previous.disabled).toBe(true)
  expect(document.activeElement).toBe(next)
  press('ArrowRight')
  expect(screen.getByRole('heading', { name: 'Bot 如何协作' })).toBeTruthy()
})

it('keeps focus on the final primary action and hands off only when activated', () => {
  const calls: string[] = []
  render(<SprixGuideCarousel finish={{ label: '开始对话', run: () => { calls.push('focus') } }} />)
  const next = screen.getByRole('button', { name: '下一张' })
  next.focus()
  fireEvent.keyDown(next, { key: 'ArrowRight' })
  fireEvent.keyDown(next, { key: 'ArrowRight' })

  const finish = screen.getByRole('button', { name: '开始对话' })
  expect(document.activeElement).toBe(finish)
  expect(calls).toEqual([])
  fireEvent.click(finish)
  expect(calls).toEqual(['focus'])
  fireEvent.keyDown(finish, { key: 'ArrowLeft' })
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '下一张' }))
})
