import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { UpdateState } from '../main/services/updateService'

const api = {
  getVersion: () => ipcRenderer.invoke('app:getVersion') as Promise<string>,
  getPlatform: () => ipcRenderer.invoke('app:getPlatform') as Promise<string>,
  getBackendPort: () => ipcRenderer.invoke('app:getBackendPort') as Promise<number | null>,
  getApiToken: () => ipcRenderer.invoke('app:getApiToken') as Promise<string>,
  getUpdateState: () => ipcRenderer.invoke('update:state') as Promise<UpdateState>,
  checkForUpdates: () => ipcRenderer.invoke('update:check') as Promise<UpdateState>,
  installUpdate: () => ipcRenderer.invoke('update:install') as Promise<UpdateState>,
  onUpdate: (listener: (state: UpdateState) => void) => {
    const handler = (_event: IpcRendererEvent, state: UpdateState) => listener(state)
    ipcRenderer.on('update:changed', handler)
    return () => { ipcRenderer.removeListener('update:changed', handler) }
  },
  savePdf: (suggestedName: string) => ipcRenderer.invoke('app:savePdf', suggestedName) as Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }>,
  getRuntimePaths: () => ipcRenderer.invoke('app:getRuntimePaths') as Promise<any>,
  openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url) as Promise<{ ok: boolean; error?: string }>,
  selectDirectory: () => ipcRenderer.invoke('dialog:selectDirectory') as Promise<string | null>,
  selectMediaFiles: () => ipcRenderer.invoke('dialog:selectMediaFiles') as Promise<string[]>,
  dbHealth: () => ipcRenderer.invoke('db:health') as Promise<{ ok: boolean; error?: string }>
}

export type DesktopApi = typeof api

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('desktop', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (fallback)
  window.desktop = api
}
