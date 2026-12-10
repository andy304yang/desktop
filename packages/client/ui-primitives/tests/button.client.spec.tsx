// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Button } from '../src/Button.tsx'

afterEach(cleanup)

it('keeps the action named and focused during loading and resumes activation when ready', () => {
  const onAction = vi.fn()
  const onSubmit = vi.fn()
  const form = (loading: boolean) => <form onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
    <Button type="submit" loading={loading} onClick={onAction}>Save</Button>
  </form>
  const view = render(form(false))
  const button = screen.getByRole('button', { name: 'Save' })
  button.focus()
  view.rerender(form(true))

  expect(screen.getByRole('button', { name: 'Save' })).toBe(button)
  expect(document.activeElement).toBe(button)
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  expect(fireEvent.click(button)).toBe(false)
  expect(onAction).not.toHaveBeenCalled()
  expect(onSubmit).not.toHaveBeenCalled()

  view.rerender(form(false))
  expect(button.hasAttribute('aria-busy')).toBe(false)
  expect(button.hasAttribute('aria-disabled')).toBe(false)
  expect(button.querySelector('svg')).toBeNull()
  fireEvent.click(button)
  expect(onAction).toHaveBeenCalledOnce()
  expect(onSubmit).toHaveBeenCalledOnce()
})
