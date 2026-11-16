import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { neutralBrand, type Branding } from '../../../../packages/branding/manifest.ts'
import {
  projectInput, setupInput, statuses, type Project, type Workspace, type WorkspaceApi,
} from '../../../../packages/domain/contracts.ts'
import './workspace.css'
import { AssistantPage, BrowserPage, MediaPage, OfficePage, SyncPage, UpdatesPage } from './tools.tsx'
import { ActivitiesPage } from './activities.tsx'

declare global { interface Window { workspace: WorkspaceApi } }

function palette(brand: Branding): CSSProperties {
  return {
    '--brand': brand.primary,
    '--secondary': brand.secondary,
    '--accent': brand.accent,
    fontFamily: brand.typography,
  } as CSSProperties
}

function formatError(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error)
}

function SetupWizard({ onReady }: { onReady: (data: Workspace) => void }) {
  const [step, setStep] = useState(0)
  const [details, setDetails] = useState({ name: '', type: '', language: 'en', region: '', administrator: '', email: '' })
  const [branding, setBranding] = useState(neutralBrand)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const labels = { name: 'Organization name', type: 'Organization type', language: 'Language code', region: 'Country or region code', administrator: 'Administrator name', email: 'Administrator email' }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const input = setupInput.safeParse({ ...details, branding })
    if (!input.success) {
      const field = input.error.issues[0]?.path[0]
      setError(field && field in labels ? 'Check the value for ' + labels[field as keyof typeof labels] + '.' : 'Check the brand settings.')
      return
    }
    if (step === 0) { setStep(1); return }
    setBusy(true)
    try { onReady(await window.workspace.setup(input.data)) }
    catch (failure) { setError(formatError(failure)) }
    finally { setBusy(false) }
  }

  return <main className="setup" style={palette(branding)} data-theme={branding.theme}>
    <form className="panel setup-form" onSubmit={submit}>
      <p className="gutter-label">Workspace setup</p>
      <h1>{step === 0 ? 'Create your organization' : 'Choose your workspace theme'}</h1>
      {step === 0 ? <div className="form-grid">
        {(Object.keys(details) as Array<keyof typeof details>).map(field =>
          <label key={field}>{labels[field]}
            <input required value={details[field]} type={field === 'email' ? 'email' : 'text'}
              maxLength={field === 'region' ? 2 : field === 'language' ? 40 : field === 'email' ? 254 : 120}
              placeholder={field === 'region' ? 'ZA' : undefined}
              onChange={event => setDetails({ ...details, [field]: field === 'region' ? event.target.value.toUpperCase() : event.target.value })} />
          </label>
        )}
      </div> : <>
        <div className="form-grid">
          {(['primary', 'secondary', 'accent'] as const).map(color =>
            <label className="capitalize" key={color}>{color} color
              <input type="color" value={branding[color]} onChange={event => setBranding({ ...branding, [color]: event.target.value })} />
            </label>
          )}
          <label>Appearance<select value={branding.theme} onChange={event => setBranding({ ...branding, theme: event.target.value as Branding['theme'] })}>
            <option value="light">Light</option><option value="dark">Dark</option>
          </select></label>
          <label>Typeface<select value={branding.typography} onChange={event => setBranding({ ...branding, typography: event.target.value as Branding['typography'] })}>
            <option>Segoe UI</option><option>Arial</option><option>Georgia</option>
          </select></label>
        </div>
        <div className="preview"><strong>{details.name}</strong><span>Projects</span></div>
      </>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions">
        {step > 0 && <button type="button" className="secondary" onClick={() => setStep(0)} disabled={busy}>Back</button>}
        <button disabled={busy}>{step === 0 ? 'Continue to branding' : 'Create local workspace'}</button>
      </div>
    </form>
  </main>
}

function Projects({ data, onChange }: { data: Workspace; onChange: (data: Workspace) => void }) {
  const [section, setSection] = useState('Projects')
  const [project, setProject] = useState<Project | null>(null)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const org = data.organization!
  const filtered = data.projects.filter(item => [item.title, item.objective].some(value => value.toLowerCase().includes(search.trim().toLowerCase())))

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setError('')
    const input = projectInput.safeParse(Object.fromEntries(new FormData(form)))
    if (!input.success) { setError('Check the project title, objective, due date, and status.'); return }
    setBusy(true)
    try {
      const result = project
        ? await window.workspace.editProject({ ...input.data, id: project.id, version: project.version })
        : await window.workspace.addProject(input.data)
      onChange(result)
      form.reset()
      setProject(null)
    } catch (failure) { setError(formatError(failure)) }
    finally { setBusy(false) }
  }

  return <div className="shell" style={palette(org.branding)} data-theme={org.branding.theme}>
    <header className="top"><strong>{org.name}</strong><span>Local workspace</span></header>
    <nav className="workspace-nav" aria-label="Workspace">
      {['Projects', 'Activities', 'Browser', 'Office', 'Media tools', 'Team sync', 'Ask AI', 'Settings'].map(label =>
        <button key={label} type="button" className="secondary" aria-current={section === label ? 'page' : undefined}
          onClick={() => { setSection(label); void window.workspace.snapshot().then(onChange).catch(() => {}) }}>{label}</button>)}
    </nav>
    {section === 'Browser' && <BrowserPage />}
    {section === 'Activities' && <ActivitiesPage data={data} onChange={onChange} />}
    {section === 'Office' && <OfficePage />}
    {section === 'Media tools' && <MediaPage />}
    {section === 'Team sync' && <SyncPage onChange={onChange} />}
    {section === 'Settings' && <UpdatesPage />}
    {section === 'Ask AI' && <AssistantPage projects={data.projects} />}
    {section === 'Projects' && <main className="workspace">
      <section>
        <div className="section-title"><h1>Projects</h1>
          <input type="search" aria-label="Search projects" placeholder="Search projects" value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        {filtered.length === 0 ? <p className="empty">{search ? 'No matching projects.' : 'Create a project to get started.'}</p> : <ul className="project-list">
          {filtered.map(item => <li className="panel" key={item.id}>
            <div className="project-title"><h2>{item.title}</h2><span>{item.status}</span></div>
            {item.objective && <p>{item.objective}</p>}
            <footer><span>{item.deadline ? 'Due ' + item.deadline : 'No due date'}</span>
              <button className="secondary" disabled={busy} onClick={() => { setError(''); setProject(item) }}>Edit<span className="visually-hidden"> {item.title}</span></button>
            </footer>
          </li>)}
        </ul>}
        <section className="activity">
          <h2>Recent activity</h2>
          <ul>{data.recent.slice(0, 8).map(entry => <li key={entry.id}>
            <span>{entry.action} · {entry.subject}</span><time dateTime={entry.occurredAt}>{new Date(entry.occurredAt).toLocaleString()}</time>
          </li>)}</ul>
        </section>
      </section>
      <form className="panel editor" onSubmit={save} key={project?.id ?? 'new'}>
        <h2>{project ? 'Edit project' : 'New project'}</h2>
        <label>Title<input name="title" maxLength={120} required defaultValue={project?.title} /></label>
        <label>Objective<textarea name="objective" maxLength={4000} rows={4} defaultValue={project?.objective} /></label>
        <label>Due date<input name="deadline" type="date" defaultValue={project?.deadline} /></label>
        <label>Status<select name="status" defaultValue={project?.status ?? statuses[0]}>{statuses.map(status => <option key={status}>{status}</option>)}</select></label>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="actions">
          {project && <button className="secondary" type="button" disabled={busy} onClick={() => { setError(''); setProject(null) }}>Cancel</button>}
          <button disabled={busy}>{project ? 'Save project' : 'Create project'}</button>
        </div>
      </form>
    </main>}
  </div>
}

function Application() {
  const [data, setData] = useState<Workspace | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    window.workspace.snapshot().then(setData).catch(failure => setError(formatError(failure)))
  }, [])
  if (error) return <main className="startup" role="alert">{error}</main>
  if (!data) return <main className="startup" role="status">Opening workspace…</main>
  return data.organization ? <Projects data={data} onChange={setData} /> : <SetupWizard onReady={setData} />
}

createRoot(document.getElementById('root')!).render(<Application />)
