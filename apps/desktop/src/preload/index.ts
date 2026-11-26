import { contextBridge, ipcRenderer } from 'electron'
import type { BrowserState } from '../../../../packages/domain/tools.ts'
import { workspaceApi, toolApi } from '../shared/bridge.ts'

const invoke = <T>(channel: string, input?: unknown): Promise<T> => ipcRenderer.invoke(channel, input)
contextBridge.exposeInMainWorld('workspace', workspaceApi(invoke))
contextBridge.exposeInMainWorld('workspaceTools', toolApi(invoke, callback => {
  const onChange = (_event: unknown, value: BrowserState) => callback(value)
  ipcRenderer.on('tools:browser-changed', onChange)
  return () => ipcRenderer.removeListener('tools:browser-changed', onChange)
}))
