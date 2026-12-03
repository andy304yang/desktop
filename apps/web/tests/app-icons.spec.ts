/** Committed install icon dimensions and the generator's opaque tile and safe-zone scale. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  APP_ICON_VARIANTS, ICON_OUTPUT_DIRECTORY, MARK_SOURCE,
  maskableDocument, tileDocument,
} from '../scripts/render-app-icons.ts'
import { pngSize } from './png-size.ts'

describe('web install icons', () => {
  it('ships every declared variant at its declared edge', async () => {
    for (const variant of APP_ICON_VARIANTS) {
      expect(pngSize(await readFile(join(ICON_OUTPUT_DIRECTORY, variant.file))))
        .toEqual([variant.size, variant.size])
    }
  })

  it('centers the official artwork on an opaque tile and shrinks only the maskable artwork', async () => {
    const source = await readFile(MARK_SOURCE, 'utf8')
    const tile = tileDocument(source)
    const maskable = maskableDocument(source)
    const art = source.match(/<path\b[^>]*>/u)![0]
    const background = '<rect width="64" height="64" fill="#fff"/>'
    expect(tile).toContain(background)
    expect(maskable).toContain(background)
    expect(tile).toContain(art)
    expect(maskable).toContain(art)
    expect(tile).toContain('translate(6.400 6.400) scale(0.800)')
    expect(maskable).toContain('translate(11.008 11.008) scale(0.656)')
  })

  it('rejects non-PNG bytes and incomplete image headers', () => {
    expect(() => pngSize(Buffer.from('<svg/>'))).toThrow(/PNG IHDR/)
    expect(() => pngSize(Buffer.alloc(33))).toThrow(/PNG IHDR/)
  })

  it('fails loudly when the square brand mark is missing', () => {
    expect(() => tileDocument('')).toThrow(/official 64-unit square SVG mark/)
    expect(() => maskableDocument('<svg viewBox="0 0 64 64"></svg>')).toThrow(/official 64-unit square SVG mark/)
  })
})
