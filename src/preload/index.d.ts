export type DesktopApi = {
  getVersion: () => Promise<string>
  getPlatform: () => Promise<string>
  getBackendPort: () => Promise<number | null>
  getRuntimePaths: () => Promise<{
    mode: 'development' | 'packaged'
    userDataDir: string
    dataDir: string
    databasePath: string
    databaseUrl: string
    mediaRoot: string
    browserProfilesRoot: string
    logsDir: string
  }>
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>
  selectDirectory: () => Promise<string | null>
  selectMediaFiles: () => Promise<string[]>
  dbHealth: () => Promise<{ ok: boolean; error?: string }>
}

declare global {
  interface Window {
    desktop: DesktopApi
  }
}
