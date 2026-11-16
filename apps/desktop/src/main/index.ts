import { app, BrowserWindow, dialog, ipcMain, protocol } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { WorkspaceStore } from '../../../../packages/storage/workspace.ts'
import { WorkspaceBrowser } from '../../../../packages/browser/browser.ts'
import { AssistantService } from '../../../../packages/ai/providers.ts'
import { OfficeLibrary } from '../../../../packages/office/office.ts'
import { MediaTools } from '../../../../packages/media/media.ts'
import { available, runtimePaths } from '../../../../packages/modules/runtime.ts'
import { browserCommand, imageOptions } from '../../../../packages/domain/tools.ts'
import { ProjectSync } from '../../../../packages/sync/client.ts'
import { DesktopUpdates } from '../../../../packages/updates/updates.ts'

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

    const profile = app.getPath('userData')
    const runtime = runtimePaths(app.isPackaged ? join(process.resourcesPath, 'runtimes') : join(process.cwd(), 'runtimes', 'ready'))
    const browser = new WorkspaceBrowser(desktop, join(profile, 'browser.json'))
    const office = new OfficeLibrary(desktop, join(profile, 'documents'), runtime)
    const media = new MediaTools(desktop, runtime)
    const assistant = new AssistantService(join(profile, 'provider.json'))
    const sync = new ProjectSync(join(profile, 'sync.json'), store)
    const updates = new DesktopUpdates(desktop, store, profile)
    const syncTimer = setInterval(() => { try { sync.tick() } catch { /* The status screen exposes invalid settings. */ } }, 15_000)
    app.once('before-quit', () => clearInterval(syncTimer))
    const askInput = z.strictObject({ prompt: z.string().trim().min(1).max(12_000), projectId: z.uuid().optional() })
    const handlers = {
      'workspace:snapshot': () => store.snapshot(),
      'workspace:setup': (input: unknown) => store.setup(input),
      'workspace:add-project': (input: unknown) => {
        if (sync.busy) throw new Error('Project sync is in progress. Save again in a moment.')
        return store.addProject(input)
      },
      'workspace:edit-project': (input: unknown) => {
        if (sync.busy) throw new Error('Project sync is in progress. Save again in a moment.')
        return store.editProject(input)
      },
      'workspace:activity-save': (input: unknown) => store.saveActivity(input),
      'workspace:activity-comment': (input: unknown) => store.addComment(input),
      'workspace:categories': (input: unknown) => store.saveCategories(input),
      'tools:browser': (input: unknown) => browser.execute(browserCommand.parse(input)),
      'tools:runtimes': async () => {
        const [office, officeConsole, python, worker, ffmpeg] = await Promise.all([
          available(runtime.office), available(runtime.officeConsole), available(runtime.python),
          available(runtime.photoWorker), available(runtime.ffmpeg),
        ])
        return { office: office && officeConsole, image: python && worker, ffmpeg }
      },
      'tools:office-list': () => office.list(),
      'tools:office-import': () => office.import(),
      'tools:office-open': (input: unknown) => office.open(z.uuid().parse(input)),
      'tools:office-version': (input: unknown) => office.checkpoint(z.uuid().parse(input)),
      'tools:office-pdf': (input: unknown) => office.exportPdf(z.uuid().parse(input)),
      'tools:office-share': async (input: unknown) => {
        const file = await office.shareable(z.uuid().parse(input))
        return sync.shareFile(file.name, file.bytes)
      },
      'tools:office-team-list': () => sync.documents(),
      'tools:office-team-receive': async (input: unknown) => {
        const file = await sync.receiveFile(z.string().parse(input))
        return office.receive(file.metadata, file.bytes)
      },
      'tools:image-batch': (input: unknown) => media.batch(imageOptions.parse(input)),
      'tools:media-convert': (input: unknown) => media.convert(z.enum(['mp4', 'wav']).parse(input)),
      'tools:provider': () => assistant.get(),
      'tools:provider-save': (input: unknown) => assistant.save(input),
      'tools:provider-test': () => assistant.ask('Reply with one short sentence confirming the connection.'),
      'tools:sync-status': () => sync.status(),
      'tools:sync-configure': (input: unknown) => sync.configure(input),
      'tools:sync-now': () => sync.run(),
      'tools:sync-resolve': (input: unknown) => sync.resolve(input),
      'tools:updates': () => updates.status(),
      'tools:update': (input: unknown) => updates.command(input),
      'tools:backup': async () => {
        const choice = await dialog.showSaveDialog(desktop, {
          title: 'Save a workspace database backup', defaultPath: 'AI Workspace backup.sqlite',
          filters: [{ name: 'Workspace database', extensions: ['sqlite'] }],
        })
        if (choice.canceled || !choice.filePath) return false
        if (await available(choice.filePath)) throw new Error('Choose a new backup filename.')
        store.backup(choice.filePath)
        return true
      },
      'tools:ask': (input: unknown) => {
        const request = askInput.parse(input)
        const project = request.projectId ? store.snapshot().projects.find(item => item.id === request.projectId) : null
        if (request.projectId && !project) throw new Error('This project is no longer available.')
        const context = project
          ? '\n\nSelected project context\nTitle: ' + project.title + '\nObjective: ' + project.objective +
            '\nStatus: ' + project.status + '\nDeadline: ' + project.deadline
          : ''
        return assistant.ask(request.prompt + context)
      },
    }
    for (const [channel, handle] of Object.entries(handlers)) {
      ipcMain.handle(channel, (event, input: unknown) => {
        const frame = event.senderFrame
        if (event.sender !== contents || !frame || frame !== contents.mainFrame || frame.url !== entry) {
          throw new Error('Untrusted workspace request.')
        }
        if (channel.startsWith('tools:') && !store.ready()) throw new Error('Complete organization setup first.')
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
