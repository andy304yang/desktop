/** Type-only Electron bridge declarations shared by the desktop shell and browser provider. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Main-issued identity of one guest reservation. */
export type DesktopBrowserLeaseId = Branded<'DesktopBrowserLeaseId'>

/** A guest's approved installation-local browser partition. */
export interface DesktopBrowserReservation {
  readonly lease: DesktopBrowserLeaseId
  readonly partition: string
}

/** Main-approved request to open an HTTP(S) page from an existing guest. */
export interface DesktopBrowserOpenRequest {
  readonly lease: DesktopBrowserLeaseId
  readonly url: string
}

export type BrowserDownloadStatus = 'pending' | 'downloading' | 'interrupted' | 'saved' | 'cancelled' | 'failed' | 'busy'

export interface DesktopBrowserDownload {
  readonly lease: DesktopBrowserLeaseId
  readonly status: BrowserDownloadStatus
  readonly name: string
  readonly progress?: number
  readonly canResume?: boolean
}

/** Origin-scoped operations; no Electron objects or arbitrary IPC cross this interface. */
export interface DesktopBrowserBridge {
  /** @param workspace - resolved storage account. @returns one approved guest reservation. */
  acquire(workspace: string): Promise<DesktopBrowserReservation>
  /** @param lease - the caller's reservation. @returns after its guest has been destroyed. */
  release(lease: DesktopBrowserLeaseId): Promise<void>
  /** @param lease - originating guest. @param listener - approved URL consumer. @returns unsubscribe callback. */
  onOpenRequested(lease: DesktopBrowserLeaseId, listener: (url: string) => void): () => void
  onDownload(lease: DesktopBrowserLeaseId, listener: (download: DesktopBrowserDownload) => void): () => void
  cancelDownload?(lease: DesktopBrowserLeaseId): Promise<void>
  resumeDownload?(lease: DesktopBrowserLeaseId): Promise<boolean>
  revealDownload?(lease: DesktopBrowserLeaseId): Promise<boolean>
}
