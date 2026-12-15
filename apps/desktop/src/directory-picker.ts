/** Window-owned workspace directory dialogs for the local Desktop renderer. */

import { app, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { constants } from 'node:fs'
import { access, lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { DESKTOP_IPC, assertDesktopSender } from './ipc.ts'

async function planProjectFolder(title: unknown): Promise<string> {
  if (typeof title !== 'string' || !title.trim() || title.length > 55 || /[<>:"/\\|?*\u0000-\u001f]/.test(title)
    || /[. ]$/.test(title) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(title)) {
    throw new Error('此项目名称无法用作文件夹名，请修改名称。')
  }
  const parent = join(await realpath(app.getPath('documents')), '闪电AI', 'Projects')
  for (let suffix = 0; suffix < 10_000; suffix++) {
    const path = join(parent, suffix === 0 ? title : title + suffix)
    try { await lstat(path) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return path
    }
  }
  throw new Error('同名文件夹过多，请修改项目名称。')
}

/**
 * Install the application-lifetime directory picker IPC handler.
 * @param getWindow - Current local application window; shell pages and subframes cannot open dialogs.
 */
export function installDesktopDirectoryPicker(getWindow: () => BrowserWindow | undefined): void {
  const pending = new WeakMap<BrowserWindow, Promise<string | null>>()
  function requireWindow(event: IpcMainInvokeEvent) {
    const window = getWindow()
    if (window === undefined || window.isDestroyed() || event.sender !== window.webContents
      || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('dsh desktop: rejected directory picker from an unowned renderer')
    }
    assertDesktopSender(event, ['app'])
    return window
  }
  ipcMain.handle(DESKTOP_IPC.directoryPick, async (event) => {
    const window = requireWindow(event)
    const existing = pending.get(window)
    if (existing !== undefined) return existing
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    const result = dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] }).then(
      ({ canceled, filePaths }) => window.isDestroyed() || canceled ? null : filePaths[0] ?? null,
    ).finally(() => { pending.delete(window) })
    pending.set(window, result)
    return result
  })
  ipcMain.handle(DESKTOP_IPC.directoryStatus, async (event, path: unknown) => {
    requireWindow(event)
    if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) throw new Error('工作区路径无效。')
    try {
      const resolved = await realpath(path)
      const comparable = (value: string) => process.platform === 'win32' ? normalize(value).toLowerCase() : normalize(value)
      if (comparable(resolved) !== comparable(path) || !(await stat(resolved)).isDirectory()) return 'missing'
      await access(resolved, constants.R_OK | constants.X_OK)
      return 'available'
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' ? 'missing' : 'unavailable'
    }
  })
  ipcMain.handle(DESKTOP_IPC.projectFolderPlan, async (event, title: unknown) => {
    requireWindow(event)
    return planProjectFolder(title)
  })
  ipcMain.handle(DESKTOP_IPC.projectFolderCreate, async (event, title: unknown, confirmedPath: unknown) => {
    requireWindow(event)
    const path = await planProjectFolder(title)
    if (path !== confirmedPath) throw new Error('文件夹已被占用。请重新确认新的目录路径。')
    const parent = dirname(path)
    for (const directory of [dirname(parent), parent]) {
      await mkdir(directory).catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      })
      if (await realpath(directory) !== directory) throw new Error('项目默认目录已被重定向，请选择实际文件夹。')
    }
    await mkdir(path).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      throw new Error('文件夹已被占用。请重新确认新的目录路径。')
    })
    return path
  })
}
