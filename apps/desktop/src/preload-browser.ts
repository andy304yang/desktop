/** Lease-scoped browser operations and one main-process event subscription per window. */
import { ipcRenderer } from 'electron'
import type { DesktopBrowserBridge, DesktopBrowserDownload, DesktopBrowserLeaseId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

/** @returns browser operations that expose neither IPC nor Electron objects. */
export function createDesktopBrowserBridge(): DesktopBrowserBridge {
  const open = leaseListeners<string>()
  const download = leaseListeners<DesktopBrowserDownload>()
  ipcRenderer.on(DESKTOP_IPC.browserOpenRequested, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || !('url' in request)
      || typeof request.lease !== 'string' || typeof request.url !== 'string') return
    open.emit(request.lease as DesktopBrowserLeaseId, request.url)
  })
  ipcRenderer.on(DESKTOP_IPC.browserDownload, (_event, value: unknown) => {
    if (typeof value !== 'object' || value === null) return
    const event = value as Partial<DesktopBrowserDownload>
    if (typeof event.lease !== 'string' || typeof event.name !== 'string' || typeof event.status !== 'string'
      || !['pending', 'downloading', 'interrupted', 'saved', 'cancelled', 'failed', 'busy'].includes(event.status)) return
    const progress = event.progress
    download.emit(event.lease, { lease: event.lease, name: event.name, status: event.status,
      ...(typeof progress === 'number' && Number.isInteger(progress) && progress >= 0 && progress <= 99 ? { progress } : {}),
      ...(event.status === 'interrupted' && event.canResume === true ? { canResume: true } : {}),
    })
  })
  return {
    acquire: workspace => ipcRenderer.invoke(DESKTOP_IPC.browserAcquire, workspace) as ReturnType<DesktopBrowserBridge['acquire']>,
    release: lease => ipcRenderer.invoke(DESKTOP_IPC.browserRelease, lease) as Promise<void>,
    cancelDownload: lease => ipcRenderer.invoke(DESKTOP_IPC.browserCancelDownload, lease) as Promise<void>,
    resumeDownload: lease => ipcRenderer.invoke(DESKTOP_IPC.browserResumeDownload, lease) as Promise<boolean>,
    revealDownload: lease => ipcRenderer.invoke(DESKTOP_IPC.browserRevealDownload, lease) as Promise<boolean>,
    onOpenRequested: open.subscribe,
    onDownload: download.subscribe,
  }
}

function leaseListeners<T>() {
  const listeners = new Map<DesktopBrowserLeaseId, Set<(value: T) => void>>()
  return {
    subscribe(lease: DesktopBrowserLeaseId, listener: (value: T) => void) {
      let callbacks = listeners.get(lease)
      if (callbacks === undefined) { callbacks = new Set(); listeners.set(lease, callbacks) }
      callbacks.add(listener)
      return () => {
        callbacks.delete(listener)
        if (callbacks.size === 0 && listeners.get(lease) === callbacks) listeners.delete(lease)
      }
    },
    emit(lease: DesktopBrowserLeaseId, value: T) {
      for (const callback of [...(listeners.get(lease) ?? [])]) {
        try { callback(value) }
        catch (error) { console.error('Desktop browser event handler failed', error) }
      }
    },
  }
}
