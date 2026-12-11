export type LocalCodexPhase = 'checking' | 'installing' | 'signing-in'

interface LocalCodexSetup {
  connect(): Promise<{ ok: true } | { ok: false; message: string }>
  cancel(): Promise<void>
  onProgress(listener: (phase: LocalCodexPhase) => void): () => void
}

export function desktopCodexBridge(): LocalCodexSetup | undefined {
  return (globalThis as { sprixLocalCodex?: LocalCodexSetup }).sprixLocalCodex
}

export function localCodexSetup(model: string): LocalCodexSetup | undefined {
  return model.startsWith('local-codex-') || model === 'gpt-6.2-sol' || model === 'gpt-5.6-luna'
    ? desktopCodexBridge() : undefined
}
