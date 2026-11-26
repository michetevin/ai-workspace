import { useState, type FormEvent } from 'react'
import {
  activityInput, statuses, type Activity, type ActivityEdit, type Workspace,
} from '../../../../packages/domain/contracts.ts'

function fields(activity: Activity): ActivityEdit {
  const { comments: _comments, ...edit } = activity
  return edit
}

export function ActivitiesPage({ data, onChange, initialProjectId, openOffice }: {
  data: Workspace; onChange: (next: Workspace) => void; initialProjectId?: string; openOffice?: () => void
}) {
  const [projectId, setProjectId] = useState(initialProjectId ?? data.projects[0]?.id ?? '')
  const [edited, setEdited] = useState<Activity | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function write(action: () => Promise<Workspace>) {
    setBusy(true)
    setError('')
    try { onChange(await action()); return true }
    catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure)
      setError(message.replace(/^Error invoking remote method '[^']+': Error: /, ''))
      return false
    } finally { setBusy(false) }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const { checklist, ...rest } = Object.fromEntries(new FormData(form))
    const items = String(checklist ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      .map(line => ({ title: line.replace(/^\[[ xX]\]\s*/, ''), complete: /^\[[xX]\]/.test(line) }))
    const input = activityInput.safeParse({ ...rest, projectId, checklist: items })
    if (!input.success) { setError('Check the activity fields and checklist.'); return }
    if (await write(() => window.workspace.saveActivity(edited ? { ...input.data, id: edited.id, version: edited.version } : input.data))) {
      form.reset()
      setEdited(null)
    }
  }
  const activities = data.activities.filter(task => task.projectId === projectId)
  const categories = Array.from(new Set([...data.categories, ...(edited ? [edited.category] : [])]))

  return <main className="tool-page">
    <div className="section-title"><h1>Activities</h1>
      <label>Project<select value={projectId} onChange={event => { setProjectId(event.target.value); setEdited(null) }}>
        {data.projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select></label>
    </div>
    {!projectId && <p className="empty">Create a project before adding activities.</p>}
    <ul className="project-list">
      {activities.map(task => <li className="panel" key={task.id}>
        <div className="project-title"><h2>{task.title}</h2><span>{task.status}</span></div>
        <p>{[task.category, task.assignee, task.deadline].filter(Boolean).join(' · ')}</p>
        {task.description && <p>{task.description}</p>}
        {task.link && <p className="document-link">Documentation address <code>{task.link}</code></p>}
        <ul className="checklist">{task.checklist.map((item, index) => <li key={index}>
          <label><input type="checkbox" disabled={busy || edited?.id === task.id} checked={item.complete}
            onChange={event => {
              const complete = event.target.checked
              void write(() => window.workspace.saveActivity({ ...fields(task), checklist: task.checklist.map((row, i) =>
                i === index ? { ...row, complete } : row) }))
            }} />{item.title}</label>
        </li>)}</ul>
        <button className="secondary" disabled={busy} onClick={() => setEdited(task)}>Edit activity</button>
        {openOffice && task.projectId === initialProjectId && <button className="secondary" onClick={openOffice}>Open project office</button>}
        <details>
          <summary>Comments ({task.comments.length})</summary>
          {task.comments.map((comment, i) => <p key={i}><strong>{comment.author}</strong> · {comment.text}</p>)}
          <form onSubmit={event => {
            event.preventDefault()
            const form = event.currentTarget
            const text = String(new FormData(form).get('comment'))
            void write(() => window.workspace.addComment({ id: task.id, text })).then(ok => { if (ok) form.reset() })
          }}><label>Comment<textarea name="comment" maxLength={4000} required /></label>
            <div className="actions"><button disabled={busy}>Add comment</button></div></form>
        </details>
      </li>)}
    </ul>
    {projectId && <form className="panel activity-editor" onSubmit={event => void save(event)} key={edited?.id ?? projectId}>
      <h2>{edited ? 'Edit activity' : 'New activity'}</h2>
      <div className="form-grid">
        <label>Title<input required name="title" maxLength={120} defaultValue={edited?.title} /></label>
        <label>Assignee<input name="assignee" maxLength={120} defaultValue={edited?.assignee} /></label>
        <label>Category<select name="category" defaultValue={edited?.category}>{categories.map(label => <option key={label}>{label}</option>)}</select></label>
        <label>Status<select name="status" defaultValue={edited?.status}>{statuses.map(label => <option key={label}>{label}</option>)}</select></label>
        <label>Due date<input name="deadline" type="date" defaultValue={edited?.deadline} /></label>
        <label>Documentation address<input name="link" type="url" defaultValue={edited?.link} maxLength={2048} /></label>
      </div>
      <label>Description<textarea name="description" maxLength={6000} defaultValue={edited?.description} /></label>
      <label>Checklist items, one per line<textarea name="checklist" rows={4} maxLength={6500}
        defaultValue={edited?.checklist.map(item => (item.complete ? '[x] ' : '[ ] ') + item.title).join('\n')} /></label>
      <div className="actions">
        {edited && <button className="secondary" type="button" onClick={() => setEdited(null)}>Cancel</button>}
        <button disabled={busy}>{edited ? 'Save changes' : 'Create activity'}</button>
      </div>
    </form>}
    <details className="panel activity-editor">
      <summary>Configure activity categories</summary>
      <form onSubmit={event => {
        event.preventDefault()
        const value = String(new FormData(event.currentTarget).get('categories'))
        void write(() => window.workspace.saveCategories(value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)))
      }}>
        <label>Categories, one per line<textarea name="categories" defaultValue={data.categories.join('\n')} maxLength={2419} required rows={5} /></label>
        <div className="actions"><button disabled={busy}>Save categories</button></div>
      </form>
    </details>
    {error && <p role="alert" className="error">{error}</p>}
  </main>
}
