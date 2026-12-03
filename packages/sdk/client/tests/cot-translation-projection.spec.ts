/** Verify that clients can still read historical records after removing the translation plugin. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createProcessDeepSeekHarness } from '../src/api.ts'

const expectedPath = fileURLToPath(new URL('./expected/cot-translation-projection.json', import.meta.url))
const fakeRuntime = fileURLToPath(new URL('./fake-runtime.ts', import.meta.url))

function isTranslationAudit(value: unknown): value is { type: 'plugin:translator/request' | 'plugin:translator/result' } {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && 'type' in value && (value.type === 'plugin:translator/request' || value.type === 'plugin:translator/result')
}

it('preserves historical translation requests and results in SDK events without replacing the main response', async () => {
  const expected = JSON.parse(await readFile(expectedPath, 'utf8')) as {
    finalResponse: string
    auditEvents: Record<string, unknown>[]
  }
  const harness = createProcessDeepSeekHarness({
    command: process.execPath, args: [fakeRuntime],
    environment: () => ({ ...process.env, FAKE_TEXT: expected.finalResponse, FAKE_SESSION_EVENTS: JSON.stringify(expected.auditEvents) }),
    description: 'scripted SDK audit projection', initializeTimeoutMs: 5000,
  })
  try {
    const result = await harness.run([{ type: 'text', text: 'Keep the original response.' }])
    const projection = {
      finalResponse: result.finalResponse,
      auditEvents: result.events.filter(isTranslationAudit),
      auditNotifications: result.notifications.filter(notification => notification.method === 'session.event'
        && isTranslationAudit(notification.params.event)).map((notification) => {
        if (notification.method !== 'session.event') throw new Error('Expected a Session event notification')
        expect(notification.params.sessionId).toBe(result.sessionId)
        return { method: notification.method, event: notification.params.event }
      }),
      assistantTexts: result.events.filter(event => event.type === 'assistant/message')
        .flatMap(event => event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : [])),
    }
    expect(projection).toEqual(expected)
    expect(projection.auditEvents).toHaveLength(2)
    for (const event of projection.auditEvents) {
      expect(event).not.toHaveProperty('surfaceOp')
      expect(event).not.toHaveProperty('sourceEventSeqs')
    }
  } finally {
    await harness.close()
  }
})
