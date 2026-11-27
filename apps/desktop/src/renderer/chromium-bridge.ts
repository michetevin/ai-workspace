import { workspaceApi, toolApi } from '../shared/bridge.ts'
import type { OfficeSession } from '../../../../packages/sync/contract.ts'

declare const chrome: {
  windows?: { create(options: { url: string }): void }
  runtime?: { id: string }
  tabs: {
    getCurrent(): Promise<{ windowId: number } | undefined>
    query(options: { windowId: number }): Promise<{ id?: number; url?: string }[]>
    update(id: number, options: { active: boolean }): Promise<unknown>
    create(options: { windowId?: number; url: string }): Promise<unknown>
  }
  storage: { session: { set(entries: Record<string, OfficeSession>): Promise<void> } }
}

if (globalThis.location.protocol === 'chrome-extension:') {
  const connection = fetch('/connection.json', { cache: 'no-store' }).then(response => {
    if (!response.ok) throw new Error('Restart AI Workspace to reconnect to your local projects.')
    return response.json() as Promise<{ url: string; token: string; editor: string | null }>
  })
  const invoke = async <T>(channel: string, input?: unknown): Promise<T> => {
    const { url, token } = await connection
    let response: Response
    try {
      const endpoint = channel === 'workspace:activity-file-write' ? new URL('/activity-file', url) : url
      response = await fetch(endpoint, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, input }), redirect: 'error', credentials: 'omit',
      })
    } catch {
      throw new Error('Restart AI Workspace to reconnect to your local projects.')
    }
    const body = await response.json()
    if (!response.ok) throw new Error(body.error ?? 'The workspace operation failed.')
    return body.result as T
  }
  window.workspace = workspaceApi(invoke)
  window.workspaceTools = toolApi(invoke, () => () => {})
  window.workspaceEditor = connection.then(config => config.editor)
  window.projectWindow = id => {
    const url = 'chrome-extension://' + chrome.runtime?.id + '/index.html?project=' + encodeURIComponent(id)
    if (chrome.windows) chrome.windows.create({ url })
    else window.open(url, '_blank', 'noopener')
  }
  window.officeTab = async session => {
    const id = crypto.randomUUID()
    await chrome.storage.session.set({ [id]: session })
    await chrome.tabs.create({ url: '/office.html?session=' + id })
  }
  window.activityTab = async (projectId, id) => {
    const url = new URL('/index.html', location.origin)
    url.searchParams.set('project', projectId)
    url.searchParams.set('activity', id)
    const current = await chrome.tabs.getCurrent()
    if (current) {
      const tabs = await chrome.tabs.query({ windowId: current.windowId })
      const existing = tabs.find(tab => tab.url === url.href)
      if (existing?.id !== undefined) { await chrome.tabs.update(existing.id, { active: true }); return }
    }
    await chrome.tabs.create({ url: url.href, windowId: current?.windowId })
  }
}
