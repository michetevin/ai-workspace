import { contextBridge, ipcRenderer } from 'electron'
import type { WorkspaceApi } from '../../../../packages/domain/contracts.ts'

const api: WorkspaceApi = {
  snapshot: () => ipcRenderer.invoke('workspace:snapshot'),
  setup: input => ipcRenderer.invoke('workspace:setup', input),
  addProject: input => ipcRenderer.invoke('workspace:add-project', input),
  editProject: input => ipcRenderer.invoke('workspace:edit-project', input),
}
contextBridge.exposeInMainWorld('workspace', api)
