import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { OfficeKit, OfficeKitError, OfficeSourceKey } from '@deepseek-ai/dsh-office-kit'
import type { OfficeImageInputExtension } from '@deepseek-ai/dsh-office-kit'

const extensions = new Set<string>(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pdf'])
const outputBytes = 16 * 1024 * 1024

export function officeFileExtension(fileName?: string): OfficeImageInputExtension | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(fileName ?? '')?.[1]?.toLowerCase()
  if (extension && extensions.has(extension)) return extension as OfficeImageInputExtension
}

export function createSprixOfficePreview(outputDirectory: string, maxInputBytes: number) {
  const ctx = new Context()
  const ready = Promise.resolve(ctx.plugin(OfficeKit, {
    outputDirectory,
    maxInputBytes,
    maxConcurrentConversions: 1,
    maxQueuedJobs: 4,
    maxReaders: 5,
  }))
  return {
    async render(
      extension: OfficeImageInputExtension,
      signal: AbortSignal,
      read: (signal: AbortSignal, maxBytes: number) => Promise<Uint8Array>,
    ) {
      await ready
      const version = randomUUID()
      try {
        const result = await ctx.officeKit.renderImages({
          extension,
          source: {
            key: OfficeSourceKey(version),
            version,
            async read(signal, maxBytes) { return { version, bytes: await read(signal, maxBytes) } },
          },
          dpi: 96,
          maxImages: 40,
          maxPixels: 4_000_000,
          maxDimension: 2400,
          maxBytes: outputBytes,
        }, signal)
        if (!result.images.length) throw new Error('文件没有可预览页面，可以下载原文件。')
        return {
          images: result.images.map(image => ({
            dataBase64: Buffer.from(image.png).toString('base64'),
            ...(image.sheet ? { sheet: image.sheet } : {}),
            ...(image.page != null ? { page: image.page } : {}),
          })),
        }
      } catch (error) {
        if (!(error instanceof OfficeKitError)) throw error
        if (error.code === 'input-too-large' || error.code === 'output-too-large') throw new Error('文件超出预览范围，可以下载原文件。')
        if (error.code === 'unavailable') throw new Error('当前安装的 Office 预览组件不可用，可以下载原文件。')
        if (error.code === 'busy') throw new Error('正在预览其他文件，请稍后重试。')
        throw new Error('无法预览此 Office 文件，可以下载原文件。')
      }
    },
    async dispose() { await ready; await ctx.fiber.dispose() },
  }
}
