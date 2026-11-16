import { BrowserWindow, session, WebContentsView, type Rectangle } from 'electron'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { type BrowserCommand, type BrowserState, type SiteEntry } from '../domain/tools.ts'
import { readJson, writeJson } from '../storage/json-file.ts'

function externalUrl(value: string) {
  try {
    const parsed = new URL(value)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null
    return parsed.href.length <= 4096 ? parsed.href : null
  } catch { return null }
}

const site = z.object({ url: z.string().refine(value => Boolean(externalUrl(value))), title: z.string().max(240) })
const sessionData = z.object({
  tabs: z.array(z.string().refine(url => url === '' || Boolean(externalUrl(url)))).max(10),
  active: z.int().min(0).max(9),
  history: z.array(site).max(150), bookmarks: z.array(site).max(100),
})

type Tab = { id: string; url: string; title: string; error: string; view: WebContentsView }

export class WorkspaceBrowser {
  readonly #session = session.fromPartition('persist:workspace-web')
  #tabs: Tab[] = []
  #active: Tab | null = null
  #attached: Tab | null = null
  #history: SiteEntry[] = []
  #bookmarks: SiteEntry[] = []
  #downloads: BrowserState['downloads'] = []
  #bounds: Rectangle | null = null
  #restored = false

  constructor(private readonly owner: BrowserWindow, private readonly statePath: string) {
    this.#session.setPermissionCheckHandler(() => false)
    this.#session.setPermissionRequestHandler((_contents, _permission, done) => done(false))
    this.#session.setDisplayMediaRequestHandler((_request, done) => done(null))
    owner.on('resize', () => this.#layout())
    owner.once('closed', () => {
      for (const tab of this.#tabs) tab.view.webContents.close({ waitForBeforeUnload: false })
    })
    this.#session.on('will-download', (_event, item, contents) => {
      if (!this.#tabs.some(tab => tab.view.webContents === contents)) { item.cancel(); return }
      const entry = { name: item.getFilename().slice(0, 240), state: 'Downloading' }
      this.#downloads = [entry, ...this.#downloads].slice(0, 30)
      item.setSaveDialogOptions({ title: 'Save browser download' })
      item.once('done', (_finished, state) => { entry.state = state; this.#notify() })
      this.#notify()
    })
  }

  execute(command: BrowserCommand): BrowserState {
    if (!this.#restored) this.#restore()
    switch (command.operation) {
      case 'show':
        this.#bounds = command.bounds
        this.#layout()
        return this.state()
      case 'state': return this.state()
      case 'add': this.#active = this.#add(); break
      case 'select':
        this.#active = this.#tabs.find(tab => tab.id === command.tabId) ?? this.#active
        this.#loadActive()
        break
      case 'close': {
        const tab = this.#tabs.find(record => record.id === command.tabId)
        if (!tab) break
        if (this.#attached === tab) {
          this.owner.contentView.removeChildView(tab.view)
          this.#attached = null
        }
        tab.view.webContents.close({ waitForBeforeUnload: false })
        this.#tabs = this.#tabs.filter(record => record !== tab)
        if (this.#active === tab) this.#active = this.#tabs.at(-1) ?? this.#add()
        this.#loadActive()
        break
      }
      case 'navigate': {
        const entered = command.url
        const destination = externalUrl(entered) ?? (!entered.includes('://') &&
          /^[\w.\-[\]:]+(?:\/[^\s]*)?$/.test(entered) ? externalUrl('https://' + entered) : null)
        if (!destination) throw new Error('Enter an HTTP or HTTPS address.')
        this.#navigate(this.#active ?? (this.#active = this.#add()), destination)
        break
      }
      case 'action': {
        const tab = this.#active
        if (!tab) break
        const contents = tab.view.webContents
        if (command.action === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
        if (command.action === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
        if (command.action === 'reload' && tab.url) this.#navigate(tab, tab.url)
        if (command.action === 'bookmark' && tab.url) {
          const found = this.#bookmarks.some(item => item.url === tab.url)
          this.#bookmarks = found ? this.#bookmarks.filter(item => item.url !== tab.url)
            : [{ url: tab.url, title: tab.title }, ...this.#bookmarks].slice(0, 100)
        }
      }
    }
    this.#layout()
    this.#save()
    this.#notify()
    return this.state()
  }

  state(): BrowserState {
    const history = this.#active?.view.webContents.navigationHistory
    return {
      tabs: this.#tabs.map(({ id, url, title, error, view }) =>
        ({ id, url, title, error, loading: view.webContents.isLoading() })),
      active: this.#active?.id ?? null,
      history: this.#history, bookmarks: this.#bookmarks, downloads: this.#downloads,
      back: history?.canGoBack() ?? false, forward: history?.canGoForward() ?? false,
    }
  }

  #restore() {
    this.#restored = true
    let saved: unknown
    try { saved = readJson(this.statePath) } catch { saved = undefined }
    const parsed = sessionData.safeParse(saved)
    if (parsed.success) {
      this.#history = parsed.data.history
      this.#bookmarks = parsed.data.bookmarks
      for (const url of parsed.data.tabs) this.#add(url)
      this.#active = this.#tabs[parsed.data.active] ?? this.#tabs[0] ?? this.#add()
    } else this.#active = this.#add()
    this.#loadActive()
  }

  #add(url = ''): Tab {
    if (this.#tabs.length >= 10) throw new Error('Close a browser tab before opening another.')
    const view = new WebContentsView({ webPreferences: {
      session: this.#session, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, devTools: false,
    } })
    const tab = { view, id: randomUUID(), url, title: url || 'New tab', error: '' }
    const contents = view.webContents
    contents.setWindowOpenHandler(({ url: target }) => {
      const next = externalUrl(target)
      if (next && this.#tabs.length < 10 && !this.owner.isDestroyed()) {
        this.#active = this.#add()
        this.#navigate(this.#active, next)
        this.#layout()
      }
      return { action: 'deny' }
    })
    contents.on('will-attach-webview', event => event.preventDefault())
    contents.on('will-frame-navigate', event => {
      if (!(externalUrl(event.url) || (!event.isMainFrame && event.url === 'about:blank'))) event.preventDefault()
    })
    contents.on('will-redirect', event => {
      if (!externalUrl(event.url)) event.preventDefault()
    })
    contents.on('did-navigate', (_event, url) => {
      if (!externalUrl(url)) return
      tab.url = url
      tab.title = url
      this.#history = [{ url, title: url }, ...this.#history.filter(item => item.url !== url)].slice(0, 150)
      this.#save()
      this.#notify()
    })
    contents.on('page-title-updated', (_event, title) => {
      tab.title = title.slice(0, 240)
      const recent = this.#history.find(item => item.url === tab.url)
      if (recent) recent.title = tab.title
      this.#save()
      this.#notify()
    })
    contents.on('did-start-loading', () => this.#notify())
    contents.on('did-stop-loading', () => this.#notify())
    this.#tabs.push(tab)
    return tab
  }

  #loadActive() {
    if (this.#active?.url && !this.#active.view.webContents.getURL() && !this.#active.view.webContents.isLoading()) {
      this.#navigate(this.#active, this.#active.url)
    }
  }

  #navigate(tab: Tab, url: string) {
    tab.error = ''
    tab.url = url
    void tab.view.webContents.loadURL(url).catch((error: { code?: string }) => {
      if (error.code === 'ERR_ABORTED' || tab.url !== url || tab.view.webContents.isDestroyed()) return
      tab.error = 'This page could not be opened.'
      this.#layout()
      this.#notify()
    })
    this.#layout()
    this.#save()
  }

  #layout() {
    if (this.owner.isDestroyed()) return
    const tab = this.#bounds && this.#active?.url && !this.#active.error ? this.#active : null
    if (this.#attached && this.#attached !== tab) this.owner.contentView.removeChildView(this.#attached.view)
    if (tab && this.#bounds) {
      const [width, height] = this.owner.getContentSize()
      const x = Math.min(width, this.#bounds.x)
      const y = Math.min(height, this.#bounds.y)
      if (tab !== this.#attached) this.owner.contentView.addChildView(tab.view)
      tab.view.setBounds({ x, y, width: Math.min(width - x, this.#bounds.width), height: Math.min(height - y, this.#bounds.height) })
    }
    this.#attached = tab
  }

  #save() {
    try { writeJson(this.statePath, {
      tabs: this.#tabs.map(tab => tab.url), active: Math.max(0, this.#tabs.indexOf(this.#active!)),
      history: this.#history, bookmarks: this.#bookmarks,
    }) } catch (error) { console.error('Browser state could not be saved', error) }
  }

  #notify() {
    if (!this.owner.isDestroyed()) this.owner.webContents.send('tools:browser-changed', this.state())
  }
}
