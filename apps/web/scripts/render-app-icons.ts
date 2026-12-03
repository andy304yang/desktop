/**
 * Render the committed Web App install icons from the official Sprix AI
 * mark in public/favicon.svg. The opaque tile follows the white background
 * of the official Apple icon.
 *
 * Rerun `pnpm --filter @deepseek-ai/dsh-web-frontend run render:app-icons`
 * after changing the favicon artwork.
 * @module render-app-icons
 */

import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Directory the generated PNGs are committed to. */
export const ICON_OUTPUT_DIRECTORY = fileURLToPath(new URL('../public/', import.meta.url))

/** Official square mark from https://a2a.shandian.work/icon.svg. */
export const MARK_SOURCE = resolve(ICON_OUTPUT_DIRECTORY, 'favicon.svg')

const MARK_EDGE = 64
const TILE_ARTWORK_SCALE = 0.8
const RENDER_SCALE = 4

/** The maskable variant scales the normal tile's artwork without scaling its background. */
export const MASKABLE_ARTWORK_SCALE = 0.82

/** Radius a platform mask is guaranteed to show, as a fraction of the icon edge. */
export const MASKABLE_SAFE_RADIUS_RATIO = 0.4

/** One committed install icon and its edge in pixels. */
export interface AppIconVariant {
  /** File name inside `public/`. */
  readonly file: string
  /** Square edge in pixels. */
  readonly size: number
  /** Which rendering the platform receives. */
  readonly kind: 'tile' | 'maskable'
}

/** Install icons declared by the manifest and Apple touch icon link. */
export const APP_ICON_VARIANTS: readonly AppIconVariant[] = [
  { file: 'icon-192.png', size: 192, kind: 'tile' },
  { file: 'icon-512.png', size: 512, kind: 'tile' },
  { file: 'icon-maskable-512.png', size: 512, kind: 'maskable' },
  { file: 'apple-touch-icon.png', size: 180, kind: 'tile' },
]

function iconDocument(source: string, scale: number): string {
  const mark = /^<svg\b[^>]*\bviewBox="0 0 64 64"[^>]*>([\s\S]+)<\/svg>$/u.exec(source.trim())?.[1]
  if (mark === undefined || !/<path\b/u.test(mark)) {
    throw new Error('app icons: expected the official 64-unit square SVG mark')
  }
  const inset = (1 - scale) * MARK_EDGE / 2
  return '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">'
    + '<rect width="64" height="64" fill="#fff"/>'
    + `<g transform="translate(${inset.toFixed(3)} ${inset.toFixed(3)}) scale(${scale.toFixed(3)})">${mark}</g>`
    + '</svg>'
}

/**
 * Wrap the official mark in an opaque install tile.
 * @param source - complete official favicon SVG.
 * @returns the tile SVG.
 */
export function tileDocument(source: string): string {
  return iconDocument(source, TILE_ARTWORK_SCALE)
}

/**
 * Wrap the official mark in an opaque maskable install tile.
 * @param source - complete official favicon SVG.
 * @returns the tile SVG with artwork kept inside the mask's safe zone.
 */
export function maskableDocument(source: string): string {
  return iconDocument(source, TILE_ARTWORK_SCALE * MASKABLE_ARTWORK_SCALE)
}

async function renderPng(document: string, size: number): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  // Downsample a separate raster so the same sampling is used on every edge.
  const raster = await sharp(Buffer.from(document), { density: 72 * size * RENDER_SCALE / MARK_EDGE })
    .png()
    .toBuffer()
  return sharp(raster).resize(size, size, { kernel: 'lanczos3' }).png().toBuffer()
}

/**
 * Render every install icon from the official mark.
 * @param source - complete official favicon SVG.
 * @returns one PNG per {@link APP_ICON_VARIANTS} entry, in declaration order.
 */
export async function renderAppIcons(source: string): Promise<readonly { variant: AppIconVariant; png: Buffer }[]> {
  return Promise.all(APP_ICON_VARIANTS.map(async variant => ({
    variant,
    png: await renderPng(variant.kind === 'maskable' ? maskableDocument(source) : tileDocument(source), variant.size),
  })))
}

async function main(): Promise<void> {
  const icons = await renderAppIcons(await readFile(MARK_SOURCE, 'utf8'))
  await Promise.all(icons.map(async ({ variant, png }) => {
    await writeFile(resolve(ICON_OUTPUT_DIRECTORY, variant.file), png)
  }))
  console.info(`app icons: wrote ${icons.map(icon => icon.variant.file).join(', ')} to ${ICON_OUTPUT_DIRECTORY}`)
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) await main()
