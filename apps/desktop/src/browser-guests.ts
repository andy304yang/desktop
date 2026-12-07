/** Main-process ownership and fixed isolation policy for Sidebar webview guests. */
import { createHash, randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, session, shell, type BrowserWindow, type DownloadItem, type Session, type WebContents } from 'electron'
import { resolveDragFileName } from '@deepseek-ai/dsh-util-file-drag'
import type { DesktopBrowserDownload, DesktopBrowserLeaseId, DesktopBrowserOpenRequest, DesktopBrowserReservation } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

interface GuestLease {
  readonly owner: WebContents
  readonly accountId: string
  readonly partition: string
  attached: boolean
  guest?: WebContents
  releaseInput?: () => void
  download?: DownloadItem
  resumeDownload?: () => boolean
  savedDownload?: { path: string; dev: number; ino: number }
}

/** Owns workspace storage partitions independently from individual tab guests. */
export class DesktopBrowserGuests {
  private readonly partitions = new Set<string>()
  private readonly leases = new Map<DesktopBrowserLeaseId, GuestLease>()
  private readonly guestLeases = new WeakMap<WebContents, DesktopBrowserLeaseId>()
  private readonly downloading = new WeakMap<WebContents, DownloadItem>()
  private accountId: string | undefined

  /** @param hostUrl - current authenticated DSH Host, which guests cannot request. */
  constructor(private readonly hostUrl: () => string | undefined) {}

  setAccount(accountId: string | undefined): void {
    if (this.accountId === accountId) return
    this.accountId = accountId
    for (const [id, lease] of this.leases) {
      if (lease.accountId !== accountId) void this.release(lease.owner, id).catch((error: unknown) => { console.error(error) })
    }
  }

  /**
   * Reserve one guest in the verified user's persisted workspace partition.
   * @param owner - authenticated primary application WebContents.
   * @param workspace - workspace identity received over IPC.
   * @param accountId - verified by the desktop market client, never by the renderer.
   * @returns opaque lease and the partition approved for it.
   */
  acquire(owner: WebContents, workspace: unknown, accountId: string): DesktopBrowserReservation {
    if (this.accountId === undefined || this.accountId !== accountId) {
      throw new Error('桌面账号已变更，请重新打开浏览器标签。')
    }
    if (typeof workspace !== 'string' || workspace.length === 0 || workspace.length > 4096) {
      throw new Error('desktop browser: a workspace storage identity is required')
    }
    const digest = createHash('sha256').update(JSON.stringify([accountId, workspace])).digest('hex')
    const partition = `persist:dsh-sidebar-browser-v1-${digest}`
    if (!this.partitions.has(partition)) {
      this.configureSession(session.fromPartition(partition), partition, accountId)
      this.partitions.add(partition)
    }
    const lease = randomUUID() as DesktopBrowserLeaseId
    this.leases.set(lease, { owner, accountId, partition, attached: false })
    return { lease, partition }
  }

  /**
   * Release only a lease issued to this application window; workspace storage survives.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   */
  async release(owner: WebContents, id: unknown): Promise<void> {
    if (typeof id !== 'string') throw new Error('desktop browser: invalid guest lease')
    const key = id as DesktopBrowserLeaseId
    const lease = this.leases.get(key)
    if (lease === undefined) return
    if (lease.owner !== owner) throw new Error('desktop browser: guest belongs to another window')
    lease.releaseInput?.()
    this.leases.delete(key)
    this.cancelDownload(lease)
    const guest = lease.guest
    if (guest !== undefined && !guest.isDestroyed()) {
      const destroyed = new Promise<void>((resolve) => { guest.once('destroyed', resolve) })
      guest.close({ waitForBeforeUnload: false })
      await destroyed
    }
  }

  cancelActiveDownload(owner: WebContents, id: unknown): void {
    const lease = this.downloadLease(owner, id)
    lease?.download?.cancel()
  }

  resumeInterruptedDownload(owner: WebContents, id: unknown): boolean {
    return this.downloadLease(owner, id)?.resumeDownload?.() ?? false
  }

  async revealSavedDownload(owner: WebContents, id: unknown): Promise<boolean> {
    const lease = this.downloadLease(owner, id)
    const saved = lease?.savedDownload
    if (!saved) return false
    const info = await lstat(saved.path).catch(() => undefined)
    if (!info?.isFile() || info.dev !== saved.dev || info.ino !== saved.ino
      || this.downloadLease(owner, id)?.savedDownload !== saved) return false
    shell.showItemInFolder(saved.path)
    return true
  }

  private downloadLease(owner: WebContents, id: unknown): GuestLease | undefined {
    const lease = typeof id === 'string' ? this.leases.get(id as DesktopBrowserLeaseId) : undefined
    return lease?.owner === owner && lease.accountId === this.accountId && !owner.isDestroyed() ? lease : undefined
  }

  /**
   * Install attachment checks before the application document can create a webview.
   * @param window - primary application window.
   * @param attachInput - attaches native input after guest ownership is verified and returns its disposer.
   */
  bind(window: BrowserWindow, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void): void {
    const owner = window.webContents
    owner.on('will-attach-webview', (event, preferences, params) => {
      const id = typeof params.src === 'string' && params.src.startsWith('about:blank#')
        ? params.src.slice('about:blank#'.length) : ''
      const lease = this.leases.get(id as DesktopBrowserLeaseId)
      if (lease === undefined || lease.owner !== owner || lease.attached || params.partition !== lease.partition) {
        event.preventDefault()
        return
      }
      lease.attached = true
      // Keep Electron's allowpopups dispatch flag; the guest handler still denies native windows.
      for (const key of Object.keys(preferences)) {
        if (key !== 'disablePopups') Reflect.deleteProperty(preferences, key)
      }
      Object.assign(preferences, {
        partition: lease.partition,
        nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
        contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
        webviewTag: false, plugins: false, navigateOnDragDrop: false, disableDialogs: true,
        devTools: !app.isPackaged,
      })
      params.httpreferrer = ''
    })
    owner.on('did-attach-webview', (_event, guest) => {
      let attachedLease: DesktopBrowserLeaseId | undefined
      // The first document is an inert about:blank carrying the approved lease.
      // Bind on the main-process event before the renderer can navigate the ready guest.
      guest.once('dom-ready', () => {
        const url = guest.getURL()
        const id = (url.startsWith('about:blank#') ? url.slice('about:blank#'.length) : '') as DesktopBrowserLeaseId
        const lease = this.leases.get(id)
        if (lease === undefined || lease.owner !== owner || lease.guest !== undefined) {
          guest.close({ waitForBeforeUnload: false })
          return
        }
        lease.guest = guest
        this.guestLeases.set(guest, id)
        attachedLease = id
        lease.releaseInput = attachInput(guest, id)
        guest.once('destroyed', () => {
          this.leases.delete(id)
          this.cancelDownload(lease)
          lease.releaseInput?.()
        })
      })
      guest.setWindowOpenHandler(({ url, postBody }) => {
        const lease = attachedLease === undefined ? undefined : this.leases.get(attachedLease)
        if (attachedLease !== undefined && lease?.guest === guest && lease.owner === owner && !owner.isDestroyed()
          && postBody === undefined && this.allowedNavigation(url)) {
          const request: DesktopBrowserOpenRequest = { lease: attachedLease, url: new URL(url).href }
          owner.send(DESKTOP_IPC.browserOpenRequested, request)
        }
        return { action: 'deny' }
      })
      guest.on('will-frame-navigate', (event) => {
        if (event.isMainFrame && !this.allowedNavigation(event.url)) event.preventDefault()
      })
      guest.on('will-redirect', (event, url, _inPlace, mainFrame) => {
        if (mainFrame && !this.allowedNavigation(url)) event.preventDefault()
      })
      guest.on('will-attach-webview', (event) => { event.preventDefault() })
      guest.on('login', (event, _details, _authInfo, callback) => { event.preventDefault(); callback() })
    })
    const releaseAll = (): void => {
      for (const [id, lease] of this.leases) {
        if (lease.owner === owner) void this.release(owner, id).catch((error: unknown) => { console.error(error) })
      }
    }
    owner.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) releaseAll()
    })
    owner.on('render-process-gone', releaseAll)
    owner.once('destroyed', releaseAll)
  }

  private configureSession(browserSession: Session, partition: string, accountId: string): void {
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setDevicePermissionHandler(() => false)
    browserSession.setDisplayMediaRequestHandler((_request, callback) => { callback({}) })
    browserSession.on('will-download', (event, item, contents) => { this.download(event, item, contents, partition) })
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      const url = new URL(details.url)
      const network = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
      callback({ cancel: this.accountId !== accountId || (network
        ? url.username !== '' || url.password !== '' || this.isApplicationHost(url)
        : !['about:', 'data:', 'blob:'].includes(url.protocol)) })
    })
  }

  private download(event: Electron.Event, item: DownloadItem, contents: WebContents, partition: string): void {
    const id = this.guestLeases.get(contents)
    const lease = id === undefined ? undefined : this.leases.get(id)
    if (id === undefined || lease === undefined || lease.accountId !== this.accountId || lease.partition !== partition || lease.guest !== contents
      || lease.owner.isDestroyed() || !this.allowedNavigation(contents.getURL())) {
      event.preventDefault()
      return
    }
    const { owner } = lease
    const name = resolveDragFileName({ name: item.getFilename(), mediaType: item.getMimeType() })
    const announce = (status: DesktopBrowserDownload['status'], fileName = name, progress?: number, canResume = false): void => {
      if (!owner.isDestroyed() && this.leases.get(id) === lease) {
        owner.send(DESKTOP_IPC.browserDownload, { lease: id, status, name: fileName,
          ...(progress !== undefined ? { progress } : {}), ...(canResume ? { canResume } : {}) } satisfies DesktopBrowserDownload)
      }
    }
    if (this.downloading.has(owner)) {
      event.preventDefault()
      if (!lease.download) announce('busy')
      return
    }
    const urls = item.getURLChain()
    if (urls.length === 0 || !urls.every(value => this.allowedDownloadUrl(value))) {
      event.preventDefault()
      announce('failed')
      return
    }
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), name), properties: ['showOverwriteConfirmation', 'createDirectory'] })
    this.downloading.set(owner, item)
    lease.download = item
    delete lease.savedDownload
    announce('pending')
    let previousProgress: number | undefined
    let downloading = false
    item.on('updated', (_event, state) => {
      if (this.downloading.get(owner) !== item) return
      delete lease.resumeDownload
      if (state === 'interrupted') {
        downloading = false
        const canResume = item.canResume()
        if (canResume) lease.resumeDownload = () => {
          if (!item.canResume()) return false
          delete lease.resumeDownload
          item.resume()
          if (this.downloading.get(owner) === item && !lease.resumeDownload && !downloading) announce('downloading', name)
          return true
        }
        announce('interrupted', name, previousProgress, canResume)
        return
      }
      const total = item.getTotalBytes()
      const received = item.getReceivedBytes()
      const progress = total > 0 ? Math.min(99, Math.floor(received * 100 / total)) : undefined
      if (downloading && previousProgress === progress) return
      downloading = true
      previousProgress = progress
      announce('downloading', name, progress)
    })
    const finish = (status: DesktopBrowserDownload['status'], fileName?: string): void => {
      if (this.downloading.get(owner) !== item) return
      this.downloading.delete(owner)
      announce(status, fileName)
    }
    item.once('done', (_event, state) => {
      delete lease.resumeDownload
      if (lease.download === item) delete lease.download
      if (state !== 'completed') {
        finish(state === 'cancelled' ? 'cancelled' : 'failed')
        return
      }
      const path = item.getSavePath()
      void lstat(path).then(info => {
        if (!info.isFile()) { finish('failed'); return }
        if (this.downloadLease(owner, id) === lease && this.downloading.get(owner) === item) {
          lease.savedDownload = { path, dev: info.dev, ino: info.ino }
        }
        finish('saved', basename(path))
      }, () => { finish('failed') })
    })
  }

  private cancelDownload(lease: GuestLease): void {
    delete lease.resumeDownload
    const item = lease.download
    if (item === undefined) return
    delete lease.download
    if (this.downloading.get(lease.owner) === item) this.downloading.delete(lease.owner)
    item.cancel()
  }

  private allowedDownloadUrl(value: string): boolean {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return this.allowedNavigation(url.protocol === 'blob:' ? url.origin : value)
  }

  private allowedNavigation(value: string): boolean {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.username === '' && url.password === ''
      && !this.isApplicationHost(url)
  }

  private isApplicationHost(url: URL): boolean {
    const value = this.hostUrl()
    if (value === undefined) return false
    const host = new URL(value)
    return url.port === host.port
      && (url.hostname === host.hostname || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  }
}
