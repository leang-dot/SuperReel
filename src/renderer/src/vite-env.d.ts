/// <reference types="vite/client" />

export type RuntimePaths = {
  mode: 'development' | 'packaged'
  userDataDir: string
  dataDir: string
  databasePath: string
  databaseUrl: string
  mediaRoot: string
  browserProfilesRoot: string
  logsDir: string
}

export interface DesktopApi {
  getVersion: () => Promise<string>
  getPlatform: () => Promise<string>
  getBackendPort: () => Promise<number | null>
  getApiToken: () => Promise<string>
  savePdf: (suggestedName: string) => Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }>
  getRuntimePaths: () => Promise<RuntimePaths>
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>
  selectDirectory: () => Promise<string | null>
  selectMediaFiles: () => Promise<string[]>
  dbHealth: () => Promise<{ ok: boolean; error?: string }>
}

declare global {
  interface Window {
    desktop?: DesktopApi
  }
}
