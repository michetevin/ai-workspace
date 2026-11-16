import { app, BrowserWindow, dialog, ipcMain, protocol } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WorkspaceStore } from '../../../../packages/storage/workspace.ts'

const origin = 'workspace://desktop'
const entry = origin + '/index.html'
const assets = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/workspace.js', 'text/javascript; charset=utf-8'],
  ['/workspace.css', 'text/css; charset=utf-8'],
])
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

protocol.registerSchemesAsPrivileged([
  { scheme: 'workspace', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])
app.setName('AI Workspace')
app.setAppUserModelId('org.aiworkspace.desktop')

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let window: BrowserWindow | null = null
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => app.quit())

  void app.whenReady().then(async () => {
    const store = new WorkspaceStore(join(app.getPath('userData'), 'workspace.sqlite'), app.getVersion())
    app.once('will-quit', () => store.close())

    protocol.handle('workspace', async request => {
      const url = new URL(request.url)
      const contentType = assets.get(url.pathname)
      if (url.host !== 'desktop' || request.method !== 'GET' || !contentType) {
        return new Response(null, { status: 404 })
      }
      const content = await readFile(join(__dirname, 'ui', url.pathname.slice(1)))
      return new Response(new Uint8Array(content), { headers: {
        'Content-Type': contentType,
        'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff',
      } })
    })

    const desktop = new BrowserWindow({
      title: 'AI Workspace',
      width: 1180,
      height: 840,
      minWidth: 760,
      minHeight: 640,
      backgroundColor: '#f3f4f8',
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        devTools: !app.isPackaged,
      },
    })
    window = desktop
    desktop.once('closed', () => { window = null })
    const contents = desktop.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', event => event.preventDefault())
    contents.on('will-attach-webview', event => event.preventDefault())
    contents.session.setPermissionRequestHandler((_sender, _permission, callback) => callback(false))
    contents.session.setPermissionCheckHandler(() => false)

    const handlers = {
      'workspace:snapshot': () => store.snapshot(),
      'workspace:setup': (input: unknown) => store.setup(input),
      'workspace:add-project': (input: unknown) => store.addProject(input),
      'workspace:edit-project': (input: unknown) => store.editProject(input),
    }
    for (const [channel, handle] of Object.entries(handlers)) {
      ipcMain.handle(channel, (event, input: unknown) => {
        const frame = event.senderFrame
        if (event.sender !== contents || !frame || frame !== contents.mainFrame || frame.url !== entry) {
          throw new Error('Untrusted workspace request.')
        }
        return handle(input)
      })
    }
    await desktop.loadURL(entry)
  }).catch(error => {
    console.error(error)
    const message = error instanceof Error ? error.message : 'An unexpected startup error occurred.'
    dialog.showErrorBox('AI Workspace could not open', message)
    app.quit()
  })
}
