/** Desktop interface typography follows stable roles while reading text stays adjustable. */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parseRules } from './stylesheet-scan.ts'

const theme = parseRules(readFileSync(new URL('../src/styles/gradient-shadow-text.css', import.meta.url), 'utf8'))
const styles = Object.fromEntries(theme.flatMap(rule => rule.declarations))
const market = parseRules(readFileSync(new URL(
  '../../ui-brand-official/src/client/MarketPages.module.css', import.meta.url,
), 'utf8'))
const agents = parseRules(readFileSync(new URL(
  '../../ui-brand-official/src/client/MyBotsPage.module.css', import.meta.url,
), 'utf8'))

it('pairs desktop title sizes and weights with their shared line heights', () => {
  expect(styles['--dsw-font-ui-page']).toBe('500 24px/32px var(--dsw-font-family)')
  expect(styles['--dsw-font-ui-hero']).toBe('500 28px/36px var(--dsw-font-family)')
  expect(styles['--dsw-font-markdown-base']).toContain('var(--dsh-content-font-size, 14px)')
  expect(styles['--dsw-font-markdown-base']).toContain('var(--dsh-content-font-delta)')
})

it('gives Agent rows precedence over group labels and supporting copy', () => {
  const group = market.find(rule => rule.selectors.includes('.groupLabel'))?.declarations
  expect(group).toContainEqual(['font', 'var(--dsw-font-xs-strong-13)'])
  expect(group).toContainEqual(['color', 'var(--market-muted)'])

  const title = agents.find(rule => rule.selectors.includes('.rowTitle'))?.declarations
  expect(title).toContainEqual(['font', 'var(--dsw-font-s-strong-14)'])
  expect(title).toContainEqual(['color', 'var(--market-text)'])

  const supporting = agents.find(rule => rule.selectors.includes('.secondary'))?.declarations
  expect(supporting).toContainEqual(['font', 'var(--dsw-font-xs-13)'])
  expect(supporting).toContainEqual(['color', 'var(--market-muted)'])
})
