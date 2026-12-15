/** Copy only content-addressed uploads from the initiating user message. Never interpret a chat path as authority to read a file. */
import { createHash } from 'node:crypto'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const invalid = '无法核对附件，请重新添加文件并确认草稿。'

/** Resolve projected file handles against the current desktop message.
 * @param turn - Current human request.
 * @param original - Read the unprojected user message if the model route replaced a file.
 * @returns Original text and typed attachment references, or a refusal to send ambiguous handles.
 */
export function draftInput(turn, original) {
  const handles = turn.content.some(block => block.type === 'text' && /^\[File .* bytes, sha256:/u.test(block.text))
  const content = handles ? original()?.content : turn.content
  const text = blocks => blocks.filter(block => block.type === 'text').map(block => block.text).join(' ').trim()
  const refs = content?.filter(block => block.type === 'file' || block.type === 'image')
  if (handles && (!refs?.some(block => block.type === 'file') || !text(turn.content).includes(text(content)))) {
    return { prompt: text(turn.content.filter(block => block.type !== 'text' || !block.text.startsWith('[File '))), invalid }
  }
  const files = refs.map(({ type, attachment, offloaded }, index) => ({
    type, attachment, offloaded,
    name: attachment.name || ('图片-' + (index + 1) + '.' + attachment.mediaType?.split('/')[1]),
  }))
  return { prompt: text(content), files }
}

/** Precheck readable uploads before preview and recheck bytes before sending temporary copies to MCP.
 * @param files - Original typed references and visible names.
 * @param store - Desktop attachment service.
 * @param signal - Current turn cancellation.
 * @param action - Optional confirmed operation that consumes ephemeral paths.
 * @returns Operation result, or nothing on a successful local check.
 */
export async function withDraftFiles(files, store, signal, action) {
  if (!files?.length) return action?.([])
  const imageBatch = files.length > 5 && files.every(file => /\.(?:webp|png|jpe?g)$/iu.test(file.name))
  if (files.length > (imageBatch ? 14 : 5) || new Set(files.map(file => file.name.toLowerCase())).size !== files.length
    || files.reduce((sum, file) => sum + file.attachment.bytes, 0) > 500 * 1024 * 1024) {
    throw new Error('请核对附件数量、总大小和重名文件。普通附件最多 5 个，参考图片最多 14 张。')
  }
  const directory = action ? await mkdtemp(join(tmpdir(), 'sprix-draft-')) : undefined
  const paths = []
  try {
    for (const { type, attachment, offloaded, name } of files) {
      signal?.throwIfAborted()
      if (!store || offloaded || !name || /[\\/:\x00-\x1f]/u.test(name) || /^\.{1,2}$/u.test(name)
        || !(attachment.bytes > 0 && attachment.bytes <= (imageBatch ? 10 : 100) * 1024 * 1024)) throw new Error(invalid)
      const chunks = type === 'image' ? [(await store.readImage(attachment, signal)).data] : store.readFileStream(attachment, signal)
      const hash = createHash('sha256')
      let size = 0
      const path = directory && join(directory, name)
      const target = path && await open(path, 'wx', 0o600)
      try {
        for await (const chunk of chunks) {
          size += chunk.length
          if (size > attachment.bytes) throw new Error(invalid)
          hash.update(chunk)
          await target?.writeFile(chunk)
        }
      } finally { await target?.close() }
      if (size !== attachment.bytes || 'sha256:' + hash.digest('hex') !== attachment.attachmentId) throw new Error(invalid)
      if (path) paths.push(path)
    }
    return await action?.(paths)
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true })
  }
}
