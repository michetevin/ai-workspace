import { useEffect, useRef, useState } from 'react'
import type { Activity, Project, Workspace } from '../../../../packages/domain/contracts.ts'

export function workspaceUrl(project?: string, folder?: string, view?: string) {
  const url = new URL('/index.html', location.origin)
  if (project) url.searchParams.set('project', project)
  if (folder) url.searchParams.set('folder', folder)
  if (view) url.searchParams.set('view', view)
  return url
}

export const fileLabels = { document: 'Writer', spreadsheet: 'Spreadsheet', presentation: 'Presentation' }
export function openItem(item: Activity) {
  if (item.file) return window.activityTab!(item.projectId, item.id)
  location.assign(workspaceUrl(item.projectId, item.id))
}

export function parents<T extends { id: string }>(items: T[], start: string | undefined, parent: (item: T) => string | undefined) {
  const path: T[] = []
  const seen = new Set<string>()
  while (start && !seen.has(start)) {
    seen.add(start)
    const item = items.find(node => node.id === start)
    if (!item) break
    path.unshift(item)
    start = parent(item)
  }
  return path
}

export function website(text: string) {
  if (!/^(?:https?:\/\/|localhost(?::\d+)?(?:\/|$)|(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]|$)|(?:\d{1,3}\.){3}\d{1,3}(?:[:/]|$))/i.test(text) || /\s/.test(text)) return
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text)
    if (url.hostname && !url.username && !url.password) return url.href
  } catch { }
}

export function CommandBar({ data, project, folder, file }: { data: Workspace; project?: Project; folder?: Activity; file?: Activity }) {
  const seed = new URLSearchParams(location.search).get('q') ?? ''
  const [query, setQuery] = useState(seed)
  const [visible, setVisible] = useState(Boolean(seed))
  const [selected, setSelected] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        field.current?.focus()
        field.current?.select()
      }
    }
    const focus = () => { field.current?.focus(); field.current?.select() }
    addEventListener('workspace-focus',focus)
    addEventListener('keydown', shortcut)
    if (seed) field.current?.focus()
    return () => {removeEventListener('keydown', shortcut);removeEventListener('workspace-focus',focus)}
  }, [])
  const raw = query.trim()
  const prefix = /^(ai|google|find)(?:\s*:\s*|\s+)/i.exec(raw)
  const term = raw.slice(prefix?.[0].length ?? 0).trim()
  const mode = prefix?.[1].toLowerCase()
  const lower = term.toLocaleLowerCase()
  const url = website(term)
  type Choice = { label: string; type: string; go: () => void }
  const choices: Choice[] = []
  const web = (href: string) => window.open(href, '_blank', 'noopener')
  const ai: Choice = {
    label: term, type: 'Ask AI', go: () => {
      const target = workspaceUrl(project?.id, folder?.id, 'Ask AI')
      sessionStorage.setItem('workspace-draft', term)
      location.assign(target)
    }
  }
  const google = { label: term, type: 'Google search', go: () => web('https://www.google.com/search?q=' + encodeURIComponent(term)) }
  const exactFile = data.activities.some(a => a.file?.name.toLocaleLowerCase() === lower)
  if (url && !mode && !exactFile) choices.push({ label: url, type: 'Open website', go: () => web(url) })
  const likelyQuestion = /\?$|^(how|why|what|when|who|can you|summari[sz]e|draft|write|explain|compare|help|create|calculate|plan|translate|list)\b/i.test(term)
  if (mode === 'ai' || (!mode && likelyQuestion)) choices.push(ai)
  if ((!mode || mode === 'find') && term) {
    const matches = (a: string) => a.toLocaleLowerCase().includes(lower)
    const projects = exactFile ? [] : data.projects.filter(p => matches(p.title))
    const activities = data.activities.filter(a => matches(a.title) || (a.file && matches(a.file.name))).sort((a, b) => Number(b.file?.name.toLocaleLowerCase() === lower) - Number(a.file?.name.toLocaleLowerCase() === lower))
    choices.push(...projects.map(p => ({ label: p.title, type: 'Project', go: () => window.projectWindow!(p.id) })),
      ...activities.map(a => ({
        label: a.title, type: (a.file ? fileLabels[a.file.kind] : 'Activity') + ' · ' +
          (data.projects.find(p => p.id === a.projectId)?.title ?? ''), go: () => { void openItem(a) }
      })))
  }
  if (url && !mode && exactFile) choices.push({ label: url, type: 'Open website', go: () => web(url) })
  if (!mode || mode === 'google') choices.push(google)
  if (!mode && !likelyQuestion) choices.push(ai)
  const pick = (index: number) => { const item = choices[index]; if (item) { setVisible(false); item.go() } }
  const disk = (a:Project|Activity)=>data.diskNames?.[a.id] || a.title
  const parts = [{name:'Home',url:workspaceUrl()}]
  for(const p of parents(data.projects,project?.id,p=>p.parentId))
    if(p.id!==data.organization?.id) parts.push({name:disk(p),url:workspaceUrl(p.id)})
  for(const a of parents(data.activities,folder?.id,a=>a.parentActivityId))
    parts.push({name:disk(a),url:workspaceUrl(a.projectId,a.id)})
  const view = new URLSearchParams(location.search).get('view')
  const end = file ? data.diskNames?.[file.id] || file.file?.name : view && !['Folder','Home'].includes(view) ? view : ''
  return <form className="command" role="search" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setVisible(false) }}
    onSubmit={e => { e.preventDefault(); if (term) pick(selected) }}>
    <span className="search-glyph" aria-hidden="true" />
    {!visible && !query && <div className="location" aria-label="Location">
      {parts.map(({name,url},i)=><a key={i} target={file?'_blank':undefined} rel="noopener" href={url.href}>{name}</a>)}
      {end && <strong>{end}</strong>}
    </div>}
    <input ref={field} aria-label="Search workspace, browse or ask AI" placeholder={visible ? "Search workspace, browse or ask AI" : "Search or enter URL"} autoComplete="off"
      value={query} onFocus={() => setVisible(true)} onChange={e => { setQuery(e.target.value); setVisible(true); setSelected(0) }}
      onKeyDown={e => {
        if (e.key === 'Escape') { setVisible(false); field.current?.blur() }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); setVisible(true)
          setSelected(i => Math.max(0, Math.min(choices.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))))
        }
      }} />
    <kbd>Ctrl K</kbd>
    {visible && term && <div className="command-results" aria-label="Navigation suggestions">
      {choices.map((c, i) => <button type="button" key={i} className={i === selected ? 'chosen' : ''}
        ref={el => { if (el && i === selected) el.scrollIntoView({ block: 'nearest' }) }}
        onMouseDown={e => e.preventDefault()} onClick={() => pick(i)}><strong>{c.label}</strong><small>{c.type}</small></button>)}
      {!choices.length && <p>No workspace matches</p>}
    </div>}
  </form>
}
