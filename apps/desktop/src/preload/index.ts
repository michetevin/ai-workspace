import { contextBridge, ipcRenderer } from 'electron'
import type { WorkspaceApi } from '../../../../packages/domain/contracts.ts'
import type { BrowserState, ToolApi } from '../../../../packages/domain/tools.ts'

const api: WorkspaceApi = {
  snapshot: () => ipcRenderer.invoke('workspace:snapshot'),
  setup: input => ipcRenderer.invoke('workspace:setup', input),
  addProject: input => ipcRenderer.invoke('workspace:add-project', input),
  editProject: input => ipcRenderer.invoke('workspace:edit-project', input),
  saveActivity: input => ipcRenderer.invoke('workspace:activity-save', input),
  addComment: input => ipcRenderer.invoke('workspace:activity-comment', input),
  saveCategories: input => ipcRenderer.invoke('workspace:categories', input),
}
contextBridge.exposeInMainWorld('workspace', api)

const tools: ToolApi = {
  browser: input => ipcRenderer.invoke('tools:browser', input),
  browserChanged: callback => {
    const onChange = (_event: unknown, value: BrowserState) => callback(value)
    ipcRenderer.on('tools:browser-changed', onChange)
    return () => ipcRenderer.removeListener('tools:browser-changed', onChange)
  },
  runtimes: () => ipcRenderer.invoke('tools:runtimes'),
  importOffice: () => ipcRenderer.invoke('tools:office-import'),
  officeFiles: () => ipcRenderer.invoke('tools:office-list'),
  openOffice: id => ipcRenderer.invoke('tools:office-open', id),
  officeVersion: id => ipcRenderer.invoke('tools:office-version', id),
  exportPdf: id => ipcRenderer.invoke('tools:office-pdf', id),
  shareOffice: id => ipcRenderer.invoke('tools:office-share', id),
  sharedOffice: () => ipcRenderer.invoke('tools:office-team-list'),
  receiveOffice: hash => ipcRenderer.invoke('tools:office-team-receive', hash),
  batchImages: input => ipcRenderer.invoke('tools:image-batch', input),
  convertMedia: profile => ipcRenderer.invoke('tools:media-convert', profile),
  provider: () => ipcRenderer.invoke('tools:provider'),
  saveProvider: input => ipcRenderer.invoke('tools:provider-save', input),
  ask: input => ipcRenderer.invoke('tools:ask', input),
  testProvider: () => ipcRenderer.invoke('tools:provider-test'),
  syncStatus: () => ipcRenderer.invoke('tools:sync-status'),
  syncConfigure: input => ipcRenderer.invoke('tools:sync-configure', input),
  syncNow: () => ipcRenderer.invoke('tools:sync-now'),
  syncResolve: input => ipcRenderer.invoke('tools:sync-resolve', input),
  updates: () => ipcRenderer.invoke('tools:updates'),
  update: input => ipcRenderer.invoke('tools:update', input),
  backup: () => ipcRenderer.invoke('tools:backup'),
}
contextBridge.exposeInMainWorld('workspaceTools', tools)
