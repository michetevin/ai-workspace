import { openItem, parents } from './navigation.tsx'
import { useState, type FormEvent } from 'react'
import {
  activityInput, statuses, type Activity, type ActivityEdit, type OfficeKind, type Workspace,
} from '../../../../packages/domain/contracts.ts'

const activityLabels = { task: 'Task', spreadsheet: 'Spreadsheet', document: 'Document', presentation: 'Presentation' }
const marks = { task: '✓', spreadsheet: '▦', document: '≡', presentation: '▱' }
type ActivityKind = keyof typeof activityLabels

function fields(activity: Activity): ActivityEdit {
  const { comments: _comments, file: _file, ...edit } = activity
  return edit
}

export function ActivitiesPage({ data, onChange, initialProjectId, folderId, embedded = false }: {
  data: Workspace; onChange: (next: Workspace) => void; initialProjectId?: string; folderId?: string; embedded?: boolean
}) {
  const [selection, setSelection] = useState(initialProjectId ?? data.projects[0]?.id ?? '')
  const requested = embedded ? new URLSearchParams(location.search).get('details') : null
  const target = requested && data.activities.find(a => a.id === requested && a.projectId === selection && a.parentActivityId === folderId)
  const [mode, setMode] = useState<ActivityKind | 'choose' | 'details' | null>(target ? 'details' : null)
  const [selectedId, setSelectedId] = useState(target ? target.id : '')
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const project = data.projects.find(item => item.id === selection)
  const activities = data.activities.filter(item => item.projectId === project?.id && item.parentActivityId === folderId)
  const visible = activities.filter(item => [item.title, item.description, item.assignee]
    .some(value => value.toLowerCase().includes(search.trim().toLowerCase())))
  const edited = mode === 'details' ? activities.find(item => item.id === selectedId) : undefined
  const canOpenTabs = Boolean(window.activityTab)
  const categoryOptions = Array.from(new Set([...data.categories, ...(edited ? [edited.category] : [])]))

  async function run(operation: () => Promise<void>) {
    setError('')
    setBusy(true)
    try { await operation() }
    catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure)
      setError(message.replace(/^Error invoking remote method '[^']+': Error: /, ''))
    } finally { setBusy(false) }
  }

  function openDetails(activity: Activity) {
    setError('')
    setSelectedId(activity.id)
    setMode('details')
  }

  function open(activity: Activity) {
    if (activity.file && window.activityTab) {
      void run(() => window.activityTab!(activity.projectId, activity.id))
    } else if (embedded) void openItem(activity)
    else openDetails(activity)
  }

  async function createFile(title: string, kind?: OfficeKind) {
    if (!project) return
    await run(async () => {
      const result = await window.workspace.createFileActivity(kind
        ? { mode: 'create', projectId: project.id, parentActivityId: folderId, title, kind }
        : { mode: 'import', projectId: project.id, parentActivityId: folderId })
      if (!result) return
      onChange(result.data)
      setMode(null)
      setSearch('')
      await window.activityTab?.(project.id, result.id)
    })
  }

  function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!project) return
    const { checklist, ...rest } = Object.fromEntries(new FormData(event.currentTarget))
    const items = String(checklist ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      .map(line => ({ title: line.replace(/^\[[ xX]\]\s*/, ''), complete: /^\[[xX]\]/.test(line) }))
    const input = activityInput.safeParse({ ...rest, parentActivityId: 'parentActivityId' in rest ? rest.parentActivityId || undefined : folderId, projectId: project.id, checklist: items })
    if (!input.success) { setError('Check the activity fields and checklist.'); return }
    void run(async () => {
      onChange(await window.workspace.saveActivity(edited ? { ...input.data, id: edited.id, version: edited.version } : input.data))
      setMode(null)
      setSearch('')
    })
  }

  return <div className={embedded ? 'folder-contents' : 'activities-page'}>
    {!embedded && <header className="activities-header">
      <div>
        <h1>{initialProjectId ? project?.title ?? 'Activities' : 'Activities'}</h1>
        {initialProjectId && (project?.objective
          ? <p>{project.objective}</p>
          : project?.deadline ? <p>Due {project.deadline}</p> : null)}
      </div>
      {initialProjectId && project && <button className="secondary" onClick={() => void run(() =>
        window.workspace.openProjectFolder(project.id))}>Project folder</button>}
      {!initialProjectId && data.projects.length > 0 && <label className="activity-project-select">Project
        <select value={selection} onChange={event => { setSelection(event.target.value); setMode(null); setSearch('') }}>
          {data.projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>}
    </header>}
    {!project && <p className="activities-empty">Create a project to start adding activities.</p>}
    {project && <section aria-label="Project activities">
      <div className="activities-list-header">
        {initialProjectId && <h2>{embedded ? 'Contents' : 'Activities'}</h2>}
        <div className="activities-list-controls">
          {activities.length > 0 && <input type="search" aria-label="Find an activity" placeholder="Find an activity"
            value={search} onChange={event => setSearch(event.target.value)} />}
          <button type="button" disabled={busy} onClick={() => { setError(''); setMode(mode === 'choose' || mode === 'task' ? null : embedded ? 'task' : canOpenTabs ? 'choose' : 'task') }}
            aria-expanded={mode !== null && mode !== 'details'}>New activity</button>
        </div>
      </div>
      {mode === 'choose' && <section className="activity-types panel" aria-label="Choose an activity type">
        {(Object.keys(activityLabels) as ActivityKind[]).map(kind => <button key={kind} type="button" className="secondary"
          disabled={busy} onClick={() => { setMode(kind); setError('') }}>
          <span aria-hidden="true" className={'activity-mark ' + kind}>{marks[kind]}</span>{(embedded && kind === 'task' ? 'Activity folder' : activityLabels[kind])}
        </button>)}
        <button className="secondary" type="button" disabled={busy} onClick={() => void createFile('')}>Add existing file</button>
      </section>}
      {mode && mode !== 'choose' && mode !== 'task' && mode !== 'details' && <form className="panel activity-compose" key={mode} onSubmit={event => {
        event.preventDefault()
        void createFile(String(new FormData(event.currentTarget).get('title')), mode)
      }}>
        <h2>New {activityLabels[mode].toLowerCase()}</h2>
        <label>Name<input name="title" required maxLength={120} autoFocus /></label>
        <div className="actions">
          <button className="secondary" type="button" disabled={busy} onClick={() => setMode('choose')}>Back</button>
          <button disabled={busy}>Create and open</button>
        </div>
      </form>}
      {(mode === 'task' || edited) && <section className="panel activity-compose" key={edited?.id ?? 'new-task'}>
        <form onSubmit={saveTask}>
          <h2>{edited ? 'Activity details' : embedded ? 'New activity' : 'New task'}</h2>
          <label>Name<input name="title" required maxLength={120} autoFocus defaultValue={edited?.title} /></label>
          <label>Description<textarea name="description" maxLength={6000} defaultValue={edited?.description} /></label>
          <div className="form-grid">
            <label>Status<select name="status" defaultValue={edited?.status}>{statuses.map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Due date<input name="deadline" type="date" defaultValue={edited?.deadline} /></label>
          </div>
          {embedded && edited && <label>Location<select name="parentActivityId" defaultValue={edited.parentActivityId ?? ''}>
            <option value="">{project.title}</option>
            {data.activities.filter(a => a.projectId === project.id && !a.file && !parents(data.activities, a.id, n => n.parentActivityId).some(p => p.id === edited.id)).map(a =>
              <option key={a.id} value={a.id}>{parents(data.activities, a.id, n => n.parentActivityId).map(n => n.title).join(' / ')}</option>)}
          </select></label>}
          <details className="activity-extra">
            <summary>Additional details</summary>
            <div className="form-grid">
              <label>Assignee<input name="assignee" maxLength={120} defaultValue={edited?.assignee} /></label>
              <label>Category<select name="category" defaultValue={edited?.category}>
                {categoryOptions.map(label => <option key={label}>{label}</option>)}
              </select></label>
            </div>
            <label>Reference link<input name="link" type="url" defaultValue={edited?.link} maxLength={2048} /></label>
            <label>Checklist, one item per line<textarea name="checklist" rows={3} maxLength={6500}
              defaultValue={edited?.checklist.map(item => (item.complete ? '[x] ' : '[ ] ') + item.title).join('\n')} /></label>
          </details>
          <div className="actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => setMode(null)}>Close</button>
            <button disabled={busy}>{edited ? 'Save details' : embedded ? 'Create activity' : 'Create task'}</button>
          </div>
        </form>
        {edited && <section className="activity-discussion">
          <h3>Comments</h3>
          {edited.comments.map((comment, i) => <p key={i}><strong>{comment.author}</strong> · {comment.text}</p>)}
          <form onSubmit={event => {
            event.preventDefault()
            const form = event.currentTarget
            const text = String(new FormData(form).get('comment'))
            void run(async () => { onChange(await window.workspace.addComment({ id: edited.id, text })); form.reset() })
          }}>
            <label>Comment<textarea name="comment" maxLength={4000} required rows={2} /></label>
            <div className="actions"><button className="secondary" disabled={busy}>Add comment</button></div>
          </form>
        </section>}
      </section>}
      {error && <p role="alert" className="error activity-error">{error}</p>}
      {visible.length === 0 && <p className="activities-empty">{search ? 'No matching activities.' : 'Add a task or start a file for this project.'}</p>}
      {visible.length > 0 && <ul className="activity-rows">
        {visible.map(activity => {
          const kind = activity.file?.kind ?? 'task'
          return <li key={activity.id}>
            <button className="activity-open" type="button" onClick={() => open(activity)} title={activity.file ? 'Open in a tab' : 'Open task'}>
              <span className={'activity-mark ' + kind} aria-hidden="true">{marks[kind]}</span>
              <span className="activity-name"><strong>{activity.title}</strong><small>{activityLabels[kind]}
                {activity.assignee ? ' · ' + activity.assignee : ''}</small></span>
            </button>
            <span className="activity-status" data-status={activity.status}>{activity.status}</span>
            {(embedded || activity.file && canOpenTabs) && <button className="secondary activity-details" aria-label={'Details for ' + activity.title}
              type="button" onClick={() => openDetails(activity)}>Details</button>}
          </li>
        })}
      </ul>}
    </section>}
    {!initialProjectId && <details className="activity-extra">
      <summary>Activity categories</summary>
      <form className="activity-compose" onSubmit={event => {
        event.preventDefault()
        const categories = String(new FormData(event.currentTarget).get('categories'))
        void run(async () => onChange(await window.workspace.saveCategories(categories.split(/\r?\n/).map(label => label.trim()).filter(Boolean))))
      }}>
        <label>Categories, one per line<textarea name="categories" key={data.categories.join('\n')} defaultValue={data.categories.join('\n')}
          maxLength={2419} required rows={5} /></label>
        <button disabled={busy}>Save categories</button>
      </form>
    </details>}
  </div>
}
