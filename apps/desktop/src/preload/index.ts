import { contextBridge, ipcRenderer } from 'electron'
import type { BrowserState } from '../../../../packages/domain/tools.ts'
import { workspaceApi, toolApi } from '../shared/bridge.ts'

if (location.href === 'workspace://desktop/tabs.html') {
  contextBridge.exposeInMainWorld('tabControls',{
    send:(command:string,value:unknown)=>ipcRenderer.send('tabs:command',command,value),
    state:(fn:(state:unknown)=>void)=>ipcRenderer.on('tabs:state',(_,state)=>fn(state)),
    focus:(fn:()=>void)=>ipcRenderer.on('tabs:focus',()=>fn())
  })
} else {
ipcRenderer.on('workspace:focus',()=>window.dispatchEvent(new Event('workspace-focus')))
const invoke = <T>(channel: string, input?: unknown): Promise<T> => ipcRenderer.invoke(channel, input)
contextBridge.exposeInMainWorld('workspace', workspaceApi(invoke))
contextBridge.exposeInMainWorld('workspaceTools', toolApi(invoke, callback => {
  const onChange = (_event: unknown, value: BrowserState) => callback(value)
  ipcRenderer.on('tools:browser-changed', onChange)
  return () => ipcRenderer.removeListener('tools:browser-changed', onChange)
}))

const editor = process.argv.find(arg => arg.startsWith('--workspace-editor='))
if (editor && location.protocol === 'workspace:' && process.isMainFrame) {
  contextBridge.exposeInMainWorld('desktopEditorUrl', editor.slice('--workspace-editor='.length))
  contextBridge.exposeInMainWorld('officeTab', (session: unknown) => invoke('workspace:open-office', session))
}

}
