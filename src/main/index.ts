import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { startBackend, stopBackend, getBackendPort } from './server'
import { getDb, disconnectDb } from './db'
import { getRuntimePaths } from './runtimePaths'
import { getApiToken } from './apiSecurity'
import { checkForUpdates, getUpdateState, installUpdate, startUpdates } from './services/updateService'

let mainWindow: BrowserWindow | null = null
let shutdown: Promise<void> | null = null
let shutdownDone = false
let reopenAfterQuit = false

function logStartup(message: string, err?: unknown): void {
  try {
    const dir = getRuntimePaths().logsDir
    fs.mkdirSync(dir, { recursive: true })
    const detail = err ? ` :: ${err instanceof Error ? (err.stack || err.message) : String(err)}` : ''
    fs.appendFileSync(path.join(dir, 'startup.log'), `[${new Date().toISOString()}] ${message}${detail}\n`, 'utf8')
  } catch {}
}

process.on('uncaughtException', (err) => {
  logStartup('Uncaught exception', err)
  console.error('[startup] uncaught exception', err)
})
process.on('unhandledRejection', (reason) => {
  logStartup('Unhandled rejection', reason)
  console.error('[startup] unhandled rejection', reason)
})

/** Saves everything and stops the services. Safe to call more than once. */
function finishWork(): Promise<void> {
  shutdown ??= stopBackend()
    .catch((err) => logStartup('Shutdown error', err))
    .then(() => disconnectDb())
    .catch(() => undefined)
    .then(() => { shutdownDone = true })
  return shutdown
}

function resolveIcon(): string | undefined {
  const candidates = [
    join(__dirname, '../../build/icon.ico'),
    join(__dirname, '../../resources/icon.ico'),
    join(process.resourcesPath || '', 'icon.ico'),
    join(process.resourcesPath || '', 'build', 'icon.ico'),
    join(app.getAppPath(), 'build', 'icon.ico')
  ]
  for (const c of candidates) {
    try { if (c && fs.existsSync(c)) return c } catch {}
  }
  return undefined
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1200,
    minHeight: 760,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0b1220',
    title: 'SuperReel',
    icon: resolveIcon(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // This window holds the API token, so it must never show another site.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    const isApp = is.dev && devUrl ? new URL(url).origin === new URL(devUrl).origin : url.startsWith('file://')
    if (isApp) return
    event.preventDefault()
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    // Only allow external opens via explicit handler; block unexpected popups.
    if (/^https?:\/\//i.test(details.url)) {
      shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    await mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    await mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle('app:getVersion', () => app.getVersion())
  ipcMain.handle('app:getPlatform', () => process.platform)
  ipcMain.handle('app:getBackendPort', () => getBackendPort())
  ipcMain.handle('app:getApiToken', () => getApiToken())
  ipcMain.handle('update:state', () => getUpdateState())
  ipcMain.handle('update:check', () => checkForUpdates(true))
  ipcMain.handle('update:install', () => installUpdate())
  ipcMain.handle('app:savePdf', async (event, suggestedName: string) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner) return { ok: false, error: 'Window not found.' }
    const name = path.basename(String(suggestedName || 'superreel-report.pdf')).replace(/[<>:"/\\|?*]/g, '-')
    const target = await dialog.showSaveDialog(owner, { defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (target.canceled || !target.filePath) return { ok: false, canceled: true }
    try {
      const pdf = await event.sender.printToPDF({ printBackground: true, pageSize: 'A4', landscape: true })
      await fs.promises.writeFile(target.filePath, pdf)
      return { ok: true, path: target.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('app:getRuntimePaths', () => {
    const p = getRuntimePaths()
    return {
      mode: p.mode,
      userDataDir: p.userDataDir,
      dataDir: p.dataDir,
      databasePath: p.databasePath,
      databaseUrl: undefined,
      mediaRoot: p.mediaRoot,
      browserProfilesRoot: p.browserProfilesRoot,
      logsDir: p.logsDir
    } // databaseUrl intentionally omitted: never expose connection strings to the renderer
  })
  ipcMain.handle('app:openExternal', async (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url)
      return { ok: true }
    }
    return { ok: false, error: 'Invalid URL' }
  })
  ipcMain.handle('dialog:selectDirectory', async () => {
    const owner = mainWindow ?? BrowserWindow.getFocusedWindow()
    if (!owner) return null
    const res = await dialog.showOpenDialog(owner, {
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })
  ipcMain.handle('dialog:selectMediaFiles', async () => {
    const owner = mainWindow ?? BrowserWindow.getFocusedWindow()
    if (!owner) return []
    const res = await dialog.showOpenDialog(owner, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Media', extensions: ['jpg', 'jpeg', 'png', 'webp', 'mp4', 'mov', 'mkv'] }
      ]
    })
    if (res.canceled) return []
    return res.filePaths
  })
  ipcMain.handle('db:health', async () => {
    try {
      const db = getDb()
      await db.$queryRaw`SELECT 1`
      return { ok: true }
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  logStartup('Second instance blocked by single-instance lock')
  app.quit()
} else {
app.on('second-instance', () => {
  // Opened again while the last upload is still finishing: come back right after.
  if (shutdown) { reopenAfterQuit = true; return }
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

app.whenReady().then(async () => {
  logStartup(`App ready (packaged=${app.isPackaged}, version=${app.getVersion()})`)
  electronApp.setAppUserModelId('com.superreel.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpc()

  try {
    await startBackend()
    logStartup('Backend started successfully')
  } catch (err) {
    logStartup('Backend failed to start', err)
    console.error('Failed to start backend:', err)
    dialog.showErrorBox('SuperReel startup error', `The local backend could not start.\n\n${err instanceof Error ? err.message : String(err)}\n\nIf another SuperReel instance is running, close it and try again.`)
  }

  try {
    await createWindow()
    logStartup('Main window created')
  } catch (err) {
    logStartup('Main window failed to create', err)
  }

  startUpdates({
    notify: (state) => mainWindow?.webContents.send('update:changed', state),
    log: logStartup,
    beforeInstall: finishWork
  })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('render-process-gone', (_event, _contents, details) => logStartup(`Window process ended: ${details.reason} (${details.exitCode})`))

app.on('window-all-closed', () => {
  logStartup('Main window closed')
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// Electron does not wait for async handlers, so hold the quit until everything is saved.
app.on('before-quit', (event) => {
  if (shutdownDone) return
  logStartup('Quit requested')
  event.preventDefault()
  void finishWork().then(() => {
    // During an update the installer opens the app again.
    if (getUpdateState().status === 'installing') return
    if (reopenAfterQuit) app.relaunch()
    app.quit()
  })
})
}
