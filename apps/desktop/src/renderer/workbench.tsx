import { BrandSettings } from './brand-settings.tsx'
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { statuses, type OfficeKind, type Project, type Workspace } from '../../../../packages/domain/contracts.ts'
import { ActivitiesPage } from './activities.tsx'
import { AssistantPage, MediaPage, OfficePage, SyncPage, UpdatesPage } from './tools.tsx'
import { CommandBar, fileLabels, openItem, parents, workspaceUrl } from './navigation.tsx'
import { Priorities } from './priorities.tsx'
import './workbench.css'

const icons: Record<string, string> = {
  Home: 'M3 10 12 3l9 7v10h-6v-7H9v7H3z', Projects: 'M3 7V5h6l2 2h10v12H3z',
  'My files': 'M5 3h9l5 5v13H5z M14 3v6h5', 'Ask AI': 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
  'Media tools': 'M3 5h18v14H3z M4 17l6-7 4 4 3-3 4 5', 'Team sync': 'M4 9a8 8 0 0 1 14-3l2 2M20 3v5h-5M20 15a8 8 0 0 1-14 3l-2-2M4 21v-5h5',
  Settings: 'M4 7h16M4 17h16M9 4v6M15 14v6', Office: 'M4 4h13v15H4z M8 8h5M8 12h5M19 8h2v14H8',
  upload: 'M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5', folder: 'M3 7V5h6l2 2h10v12H3z',
}
export function Icon({ name }: { name: string }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>
}
export function FileMark({ kind }: { kind: OfficeKind }) {
  return <span aria-hidden="true" className={'file-mark ' + kind}><i /></span>
}
function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} onCancel={close} aria-label={title} className="work-dialog"><header><h2>{title}</h2><button onClick={close} aria-label="Close">×</button></header>{children}</dialog>
}
type Modal = { kind: 'project'; edit?: Project } | { kind: OfficeKind }

export function Workbench({ data, onChange, style }: { data: Workspace; onChange: (w: Workspace) => void; style: CSSProperties }) {
  const org = data.organization!
  const route = new URLSearchParams(location.search)
  const project = data.projects.find(p => p.id === route.get('project'))
  const folder = data.activities.find(a => !a.file && a.id === route.get('folder') && a.projectId === project?.id)
  const view = route.get('view') || (project ? 'Folder' : 'Home')
  const mine = project?.id === org.id
  const [modal, setModal] = useState<Modal>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('')
  const [status, setStatus] = useState('')
  const [draft] = useState(() => sessionStorage.getItem('workspace-draft') ?? '')
  const regularProjects = data.projects.filter(p => p.id !== org.id)
  const childProjects = regularProjects.filter(p => p.parentId === project?.id)
  const recentFiles = (data.recentFileIds ?? []).map(id => data.activities.find(a => a.id === id)).filter(a => !!a?.file)
  const ancestry = parents(regularProjects, project?.id, p => p.parentId)
  const folders = parents(data.activities, folder?.id, a => a.parentActivityId)
  const title = view === 'Folder' ? folder?.title ?? project?.title ?? 'Workspace' : view
  useEffect(() => {
    document.title = title + ' · ' + org.name
    if (view === 'Ask AI') sessionStorage.removeItem('workspace-draft')
    let active = true
    const refresh = () => void window.workspace.snapshot().then(w => { if (active) onChange(w) }).catch(e => { if (active) setError(String(e)) })
    addEventListener('focus', refresh)
    return () => { active = false; removeEventListener('focus', refresh) }
  }, [title, org.name, view, onChange])
  const navigate = (target: string) => location.assign(target === 'Home' ? workspaceUrl() : target === 'Projects' ? workspaceUrl(undefined, undefined, target) : workspaceUrl(project?.id, folder?.id, target))
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError('')
    try { await action() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  function openMine() { void run(async () => { await window.workspace.homeFiles(); location.assign(workspaceUrl(org.id)) }) }
  function openProject(p: Project) {
    if (project) location.assign(workspaceUrl(p.id))
    else window.projectWindow!(p.id)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!modal) return
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('title') ?? '').trim()
    await run(async () => {
      if (modal.kind === 'project') {
        const edit = modal.edit
        const input = {
          title: name, objective: String(fields.get('objective') ?? ''), deadline: String(fields.get('deadline') ?? ''),
          status: (String(fields.get('status') ?? 'Planned')) as Project['status'], parentId: edit ? edit.parentId : project?.id
        }
        onChange(edit ? await window.workspace.editProject({ ...input, id: edit.id, version: edit.version }) : await window.workspace.addProject(input))
      } else {
        const result = await window.workspace.createFileActivity({ mode: 'create', kind: modal.kind, title: name, projectId: project?.id ?? org.id, parentActivityId: folder?.id })
        if (result) { onChange(result.data); await window.activityTab!(project?.id ?? org.id, result.id) }
      }
      setModal(undefined)
    })
  }
  function importFile() {
    void run(async () => {
      const result = await window.workspace.createFileActivity({ mode: 'import', projectId: project?.id ?? org.id, parentActivityId: folder?.id })
      if (result) { onChange(result.data); await window.activityTab!(project?.id ?? org.id, result.id) }
    })
  }
  function launchers() {
    return <section className="creation-section" aria-label="Create a file"><div className="section-line"><h2>Create a file</h2><button className="link-button" onClick={importFile}><Icon name="upload" /> Import file</button></div>
      <div className="launch-grid">{(Object.keys(fileLabels) as OfficeKind[]).map(kind => <button key={kind} className={'launcher ' + kind} onClick={() => { setError(''); setModal({ kind }) }}>
        <FileMark kind={kind} /><span>{fileLabels[kind]}</span><b aria-hidden="true">＋</b></button>)}</div></section>
  }
  function cards(items: Project[]) {
    return <div className="card-grid">{items.map(p => {
      const tasks = data.activities.filter(a => a.projectId === p.id && !a.file)
      const done = tasks.filter(a => a.status === 'Complete').length
      return <article key={p.id} className="project-card" data-tone={parseInt(p.id[0], 16) % 4}>
        <button className="card-open" onClick={() => openProject(p)}><span className="card-cover"><i className="folder-art" /><small>{p.status}</small></span>
          <strong>{p.title}</strong><span className="card-description">{p.objective || (p.deadline ? 'Due ' + p.deadline : 'No objective yet')}</span>
          {tasks.length > 0 && <span className="task-meter"><progress value={done} max={tasks.length} aria-label="Tasks completed" />{done}/{tasks.length} done</span>}</button>
        <button className="card-edit" aria-label={'Edit ' + p.title} onClick={() => { setError(''); setModal({ kind: 'project', edit: p }) }}>Edit</button></article>
    })}</div>
  }
  function recentTarget(action: string, subject: string) {
    if (action.startsWith('Activity')) {
      const matches = data.activities.filter(a => a.title === subject)
      if (matches.length === 1) return () => void run(async () => { await openItem(matches[0]) })
    }
    if (action.startsWith('Project')) {
      const matches = regularProjects.filter(p => p.title === subject)
      if (matches.length === 1) return () => openProject(matches[0])
    }
  }
  const newProject = () => { setError(''); setModal({ kind: 'project' }) }
  const tools = ['Ask AI', 'Office', 'Media tools', 'Team sync', 'Settings']
  function navItem(label: string) {
    return <button key={label} aria-current={(label === view || (label === 'My files' && mine && view === 'Folder')) ? 'page' : undefined}
      onClick={() => label === 'My files' ? openMine() : navigate(label)}><Icon name={label} />{label === 'Office' ? 'Office library' : label}</button>
  }
  function fileRows() {
    return <section className="file-section"><div className="section-line"><h2>Recently opened</h2><button className="link-button" onClick={openMine}>My files ↗</button></div>
      {recentFiles.length ? <ul className="recent-files">{recentFiles.slice(0, 7).map(a => a && a.file && <li key={a.id}><button onClick={() => void run(async () => { await openItem(a) })}><FileMark kind={a.file.kind} /><span><strong>{a.title}</strong><small>{data.projects.find(p => p.id === a.projectId)?.title}</small></span><em>{a.file.name.split('.').at(-1)?.toUpperCase()}</em></button></li>)}</ul> :
        <p className="quiet-empty">Files you open will appear here.</p>}</section>
  }
  return <div className="shell studio" data-theme={org.branding.theme} style={style}>
    <aside className="studio-rail"><div className="studio-brand"><img width="31" height="31" src={org.branding.logo ?? "/workspace-icon.png"} alt="" /><strong>{org.branding.logo ? org.name : "AI Workspace"}</strong></div>
      <div className="org-name">{org.name}</div><nav aria-label="Workspace navigation">{['Home', 'Projects', 'My files'].map(navItem)}<hr />{tools.map(navItem)}</nav></aside>
    <div className="studio-main"><header className="studio-top"><CommandBar data={data} project={project} folder={folder} /><span className="avatar" title={org.administrator}>{org.administrator.slice(0, 1).toUpperCase()}</span></header>
      {error && !modal && <p role="alert" className="error">{error}</p>}
      <div className="studio-body">
        {project && <nav className="crumbs" aria-label="Folder path"><a href={workspaceUrl().href}>Home</a>{(mine ? [project] : ancestry).map(p => <a key={p.id} href={workspaceUrl(p.id).href}>{p.title}</a>)}{folders.map(a => <a key={a.id} href={workspaceUrl(project.id, a.id).href}>{a.title}</a>)}</nav>}
        {view === 'Home' && <main>
          <div className="page-title"><h1>Workspace home</h1><button className="primary" onClick={newProject}>＋ New project</button></div>
          <Priorities projects={regularProjects} activities={data.activities} />
          {launchers()}
          <section><div className="section-line"><h2>Projects</h2><button className="link-button" onClick={() => navigate('Projects')}>View all ↗</button></div>
            {childProjects.length ? cards(childProjects.slice(0, 4)) : <button className="empty-create" onClick={newProject}><Icon name="folder" /> Create your first project</button>}</section>
          <div className="recent-grid">{fileRows()}<section><div className="section-line"><h2>Recent activity</h2></div><ul className="timeline">{data.recent.slice(0, 5).map(entry => {
            const open = recentTarget(entry.action, entry.subject)
            return <li key={entry.id}><span>{entry.action}</span>{open ? <button className="timeline-open" onClick={open}>{entry.subject}</button> : <strong>{entry.subject}</strong>}<time>{new Date(entry.occurredAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time></li>
          })}</ul></section></div></main>}
        {view === 'Projects' && <main><div className="page-title"><h1>Projects</h1><button className="primary" onClick={newProject}>＋ New project</button></div>
          <div className="project-filters"><input aria-label="Filter projects" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Find a project" /><select aria-label="Project status" value={status} onChange={e => setStatus(e.target.value)}><option value="">All statuses</option>{statuses.map(s => <option key={s}>{s}</option>)}</select></div>
          {cards(regularProjects.filter(p => (!status || p.status === status) && (p.title + ' ' + p.objective).toLowerCase().includes(filter.toLowerCase())))}
          {!regularProjects.some(p => (!status || p.status === status) && (p.title + ' ' + p.objective).toLowerCase().includes(filter.toLowerCase())) && <p className="quiet-empty">No projects here yet.</p>}</main>}
        {view === 'Folder' && project && <main><div className="page-title"><div><p>{folder ? 'Activity' : mine ? 'Personal files' : project.parentId ? 'Subproject' : 'Project'}</p><h1>{title}</h1></div>
          {!folder && !mine && <button className="primary" onClick={newProject}>＋ New subproject</button>}</div>
          {(folder?.description || (!folder && project.objective)) && <p className="scope-description">{folder?.description || project.objective}</p>}
          {launchers()}{!folder && childProjects.length > 0 && <section><div className="section-line"><h2>Subprojects</h2></div>{cards(childProjects)}</section>}
          <ActivitiesPage key={folder?.id ?? project.id} data={data} onChange={onChange} initialProjectId={project.id} folderId={folder?.id} embedded />
          <button className="link-button folder-link" onClick={() => void run(() => window.workspace.openProjectFolder(project.id))}>Open local project folder ↗</button>
          <details className="activity-extra"><summary>Activity categories</summary><form onSubmit={e => { e.preventDefault(); const value = new FormData(e.currentTarget).get('categories'); void run(async () => onChange(await window.workspace.saveCategories(String(value).split(/\r?\n/).map(s => s.trim()).filter(Boolean)))) }}><label>Categories, one per line<textarea name="categories" defaultValue={data.categories.join('\n')} /></label><button className="primary">Save categories</button></form></details></main>}
        {view === 'Ask AI' && <AssistantPage projects={data.projects} initialProjectId={project?.id} folderId={folder?.id} draft={draft} />}
        {view === 'Office' && <OfficePage projectId={project?.id} />}
        {view === 'Media tools' && <MediaPage />}{view === 'Team sync' && <SyncPage onChange={onChange} />}
        {view === 'Settings' && <><BrandSettings data={data} onChange={onChange}/><UpdatesPage /></>}
      </div></div>
    {modal && <Dialog title={modal.kind === 'project' ? (modal.edit ? 'Edit project' : project ? 'New subproject' : 'New project') : 'New ' + fileLabels[modal.kind]} close={() => { if (!busy) setModal(undefined) }}>
      <form onSubmit={submit}><label>Name<input name="title" maxLength={120} required autoFocus defaultValue={modal.kind === 'project' ? modal.edit?.title : ''} /></label>
        {modal.kind === 'project' && <><label>Objective<textarea name="objective" maxLength={4000} defaultValue={modal.edit?.objective} /></label><div className="form-grid"><label>Status<select name="status" defaultValue={modal.edit?.status}>{statuses.map(s => <option key={s}>{s}</option>)}</select></label><label>Due date<input name="deadline" type="date" defaultValue={modal.edit?.deadline} /></label></div></>}
        {modal.kind !== 'project' && <p className="dialog-location">Save in {folder?.title ?? project?.title ?? 'My files'}</p>}
        {error && <p role="alert" className="error">{error}</p>}<div className="actions"><button className="secondary" type="button" disabled={busy} onClick={() => setModal(undefined)}>Cancel</button>
          <button className="primary" disabled={busy}>{modal.kind === 'project' ? (modal.edit ? 'Save changes' : 'Create project') : 'Create and open'}</button></div></form></Dialog>}
  </div>
}
