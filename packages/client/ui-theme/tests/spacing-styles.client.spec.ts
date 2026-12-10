/** Desktop layout spacing uses the theme scale across pages, panels, and form groups. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { packageStylesheets, parseRules, varReferences } from './stylesheet-scan.ts'

const themeCss = readFileSync(new URL('../src/styles/base.css', import.meta.url), 'utf8')
const tokens = new Map(parseRules(themeCss).flatMap(rule => rule.declarations)
  .filter(([name]) => /^--dsw-(?:space|gap|inset)-/.test(name)))

const featureStyles = [
  'ui-brand-official/src/client/HomeWorkspace.module.css',
  'ui-brand-official/src/client/MarketPages.module.css',
  'ui-brand-official/src/client/MyBotsPage.module.css',
  'ui-brand-official/src/client/TaskRecords.module.css',
  'ui-brand-official/src/client/WorkspacePages.module.css',
  'ui-settings-account/src/client/AccountSection.module.css',
  'ui-settings-account/src/client/SprixWallet.module.css',
  'ui-primitives/src/SprixGuideCarousel.module.css',
]

const nativeClearance = new Map([
  // Toolbar height and the leading window-control area belong to the desktop frame.
  ['MyBotsPage.module.css|.backBar.backBar|padding-block-start', 36],
  ['WorkspacePages.module.css|.loginHeader|padding-inline', 82],
])

function unscaledSpacing(fileName: string, css: string): string[] {
  return parseRules(css).flatMap(rule => rule.declarations.flatMap(([property, value]) => {
    if (!/^(?:padding|margin|gap|column-gap|row-gap)(?:-[\w-]+)?$/.test(property)) return []
    const allowed = nativeClearance.get(`${fileName}|${rule.selectors.join(', ')}|${property}`)
    const lengths = [...value.matchAll(/(-?(?:\d*\.)?\d+)px\b/g)].map(match => Number(match[1]))
    return lengths.some(length => length !== 0 && length !== allowed)
      ? [`${rule.selectors.join(', ')}: ${property}: ${value}`]
      : []
  }))
}

describe('shared spacing', () => {
  it('keeps the primitive values and semantic relationships used in Figma', () => {
    for (const size of [2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48]) {
      expect(tokens.get(`--dsw-space-${size}`)).toBe(`${size}px`)
    }
    expect(Object.fromEntries([...tokens].filter(([name]) => !name.startsWith('--dsw-space-')))).toEqual({
      '--dsw-gap-label': 'var(--dsw-space-4)',
      '--dsw-gap-actions': 'var(--dsw-space-8)',
      '--dsw-gap-section-heading': 'var(--dsw-space-8)',
      '--dsw-gap-section': 'var(--dsw-space-24)',
      '--dsw-inset-row': 'var(--dsw-space-12)',
      '--dsw-inset-panel': 'var(--dsw-space-24)',
      '--dsw-inset-page-narrow': 'var(--dsw-space-24)',
      '--dsw-inset-page-wide': 'var(--dsw-space-32)',
    })
  })

  it('resolves shared spacing references in client styles', () => {
    const missing = packageStylesheets().filter(file => file.includes('/packages/client/') && file.includes('/src/'))
      .flatMap(file => varReferences(readFileSync(file, 'utf8'))
        .filter(name => /^--dsw-(?:space|gap|inset)-/.test(name) && !tokens.has(name))
        .map(name => `${file}: ${name}`))
    expect(missing).toEqual([])
  })

  it('lets the shared overlay own the window inset for the external Agent dialog', () => {
    const modal = readFileSync(new URL('../../ui-primitives/src/Modal.module.css', import.meta.url), 'utf8')
    const market = readFileSync(new URL('../../ui-brand-official/src/client/MarketPages.module.css', import.meta.url), 'utf8')
    expect(parseRules(modal).find(rule => rule.selectors.includes('.root'))?.declarations)
      .toContainEqual(['padding', 'max(var(--dsw-inset-panel), var(--dsh-frame-overlay-top, 0px)) var(--dsw-inset-panel)'])
    expect(parseRules(market).find(rule => rule.selectors.includes('.connectModal.connectModal'))?.declarations)
      .toContainEqual(['width', 'min(508px, 100%)'])
  })

  it('requires tokens for new page and form spacing while allowing native clearance and zero', () => {
    expect(unscaledSpacing('test.css', '.row { gap: 8px; padding: 3px var(--dsw-space-8); margin: 0; }'))
      .toEqual(['.row: gap: 8px', '.row: padding: 3px var(--dsw-space-8)'])
    for (const path of featureStyles) {
      const css = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
      expect(unscaledSpacing(path.split('/').pop() ?? '', css), path).toEqual([])
    }
  })
})
