import { app } from 'electron'
import { autoUpdater } from 'electron-updater'

export type UpdateState = {
  status: 'unsupported' | 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'installing' | 'error'
  current: string
  latest: string | null
  percent: number
  message: string | null
}

const FIRST_CHECK_MS = 10_000
const CHECK_EVERY_MS = 4 * 60 * 60_000

let state: UpdateState = { status: 'idle', current: app.getVersion(), latest: null, percent: 0, message: null }
let notify: (state: UpdateState) => void = () => {}
let log: (message: string, err?: unknown) => void = () => {}
let beforeInstall: () => Promise<void> = async () => {}
let installing = false

function set(patch: Partial<UpdateState>): UpdateState {
  state = { ...state, ...patch }
  notify(state)
  return state
}

export const getUpdateState = (): UpdateState => state

/** Looks for a newer release. Only a check the user asked for reports a problem on screen. */
export async function checkForUpdates(asked: boolean): Promise<UpdateState> {
  // Never replace "available" or a running download with the result of a new check.
  if (state.status === 'unsupported' || state.status === 'checking' || installing) return state
  const before = state
  if (state.status !== 'available') set({ status: 'checking', message: null })
  try {
    const result = await autoUpdater.checkForUpdates()
    return result?.isUpdateAvailable
      ? set({ status: 'available', latest: result.updateInfo.version, message: null })
      : set({ status: 'latest', latest: null, message: null })
  } catch (err) {
    log('Update check failed', err)
    if (!asked || before.status === 'available') return set(before)
    return set({ status: 'error', message: 'Could not check for updates. Check your internet connection and try again.' })
  }
}

/** One press: download, let the current post finish, install, open again. */
export async function installUpdate(): Promise<UpdateState> {
  if (installing || !state.latest) return state
  installing = true
  set({ status: 'downloading', percent: 0, message: null })
  try {
    await autoUpdater.downloadUpdate()
  } catch (err) {
    installing = false
    log('Update download failed', err)
    return set({ status: 'error', message: 'The update could not be downloaded. Nothing was changed.' })
  }
  set({ status: 'installing', percent: 100 })
  log(`Installing update ${state.latest}`)
  // The installer closes the app, so everything must be saved before it starts.
  await beforeInstall()
  autoUpdater.once('error', (err) => {
    // The services are already stopped: open the current version again instead of leaving a dead window.
    log('Update install failed', err)
    app.relaunch()
    app.exit(0)
  })
  autoUpdater.quitAndInstall(true, true)
  return state
}

export function startUpdates(options: {
  notify: (state: UpdateState) => void
  log: (message: string, err?: unknown) => void
  beforeInstall: () => Promise<void>
}): void {
  notify = options.notify
  log = options.log
  beforeInstall = options.beforeInstall

  // An installed app reads its update address from the build. This one is for tests, and only in development.
  const testConfig = app.isPackaged ? undefined : process.env.SUPERREEL_UPDATE_CONFIG
  if (!app.isPackaged && !testConfig) {
    set({ status: 'unsupported' })
    return
  }
  if (testConfig) {
    autoUpdater.forceDevUpdateConfig = true
    autoUpdater.updateConfigPath = testConfig
  }
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.logger = null
  autoUpdater.on('error', () => {}) // Handled where each call is awaited.
  autoUpdater.on('download-progress', (p) => {
    const percent = Math.floor(p.percent)
    if (percent !== state.percent) set({ percent })
  })
  setTimeout(() => void checkForUpdates(false), testConfig ? 500 : FIRST_CHECK_MS)
  setInterval(() => void checkForUpdates(false), CHECK_EVERY_MS)
}
