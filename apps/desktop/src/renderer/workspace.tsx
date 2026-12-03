import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { neutralBrand, type Branding } from '../../../../packages/branding/manifest.ts'
import {
  projectInput, setupInput, statuses, type Project, type Workspace, type WorkspaceApi,
} from '../../../../packages/domain/contracts.ts'
import type { OfficeSession } from '../../../../packages/sync/contract.ts'
import './workspace.css'
import { AssistantPage, BrowserPage, MediaPage, OfficePage, SyncPage, UpdatesPage } from './tools.tsx'
import { Workbench } from './workbench.tsx'
import { ActivitiesPage } from './activities.tsx'
import { ActivityDocument } from './activity-document.tsx'

declare global {
  interface Window {
    workspace: WorkspaceApi
    projectWindow?: (id: string) => void
    officeTab?: (session: OfficeSession) => Promise<void>
    activityTab?: (projectId: string, id: string) => Promise<void>
    workspaceEditor?: Promise<string | null>
  }
}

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
  const requested = new URLSearchParams(window.location.search).get('project')
  const active = data.projects.find(item => item.id === requested)
  useEffect(() => {
    document.title = active?.title ?? 'AI Workspace'
    return () => { document.title = 'AI Workspace' }
  }, [active?.title])
  const [section, setSection] = useState(active ? 'Activities' : 'Projects')
  const [project, setProject] = useState<Project | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const org = data.organization!
  const filtered = data.projects.filter(item => (!status || item.status === status) &&
    [item.title, item.objective].some(value => value.toLowerCase().includes(search.trim().toLowerCase())))
  const navigation = ['Projects', 'Activities', ...(window.activityTab ? [] : ['Office']), 'Ask AI', ...(window.projectWindow ? [] : ['Browser']),
    'Media tools', 'Team sync', 'Settings']
  function navigate(label: string) {
    setSection(label)
    void window.workspace.snapshot().then(onChange).catch(failure => setError(formatError(failure)))
  }
  function startProject(item: Project | null) {
    setProject(item)
    setError('')
    setEditorOpen(true)
  }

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
      setEditorOpen(false)
      window.scrollTo(0, 0)
    } catch (failure) { setError(formatError(failure)) }
    finally { setBusy(false) }
  }

  return <div className="shell workspace-shell" style={palette(org.branding)} data-theme={org.branding.theme}>
    <aside className="workspace-rail">
      <header className="workspace-brand">
        <span className="organization-mark" aria-hidden="true">{org.name.slice(0, 1).toUpperCase()}</span>
        <strong>{org.name}</strong>
      </header>
      <nav className="workspace-menu" aria-label="Workspace">
        {navigation.map(label => <button key={label} type="button" aria-current={section === label ? 'page' : undefined}
          onClick={() => navigate(label)}>{label}</button>)}
      </nav>
    </aside>
    <div className="workspace-content">
    {active && section !== 'Activities' && <div className="project-banner"><strong>{active.title}</strong><span>{active.status}</span>
      <button className="secondary" onClick={() => void window.workspace.openProjectFolder(active.id)
        .catch(failure => setError(formatError(failure)))}>Open local folder</button></div>}
    {section === 'Browser' && <BrowserPage />}
    {section === 'Activities' && <ActivitiesPage data={data} onChange={onChange} initialProjectId={active?.id} />}
    {section === 'Office' && <OfficePage projectId={active?.id} />}
    {section === 'Media tools' && <MediaPage />}
    {section === 'Team sync' && <SyncPage onChange={onChange} />}
    {section === 'Settings' && <UpdatesPage />}
    {section === 'Ask AI' && <AssistantPage projects={data.projects} initialProjectId={active?.id} />}
    {section === 'Projects' && <main className="projects-home">
      <header className="projects-header">
        <div><h1>Projects</h1><p>{data.projects.length} {data.projects.length === 1 ? 'project' : 'projects'} in your workspace</p></div>
        <button onClick={() => startProject(null)}>New project</button>
      </header>
      <div className="home-columns">
      <section aria-label="Project list">
        <div className="project-filters">
          <input type="search" aria-label="Search projects" placeholder="Find a project" value={search} onChange={event => setSearch(event.target.value)} />
          <select aria-label="Project status" value={status} onChange={event => setStatus(event.target.value)}>
            <option value="">All statuses</option>{statuses.map(value => <option key={value}>{value}</option>)}
          </select>
        </div>
        {filtered.length === 0 ? <p className="empty">{search || status ? 'No matching projects.' : 'Create a project to organize activities and files.'}</p> : <ul className="project-list home-projects">
          {filtered.map(item => <li className="panel" key={item.id}>
            <div className="project-title"><h2>{item.title}</h2><span className="project-status" data-status={item.status}>{item.status}</span></div>
            {item.objective && <p>{item.objective}</p>}
            <footer><span>{data.activities.filter(activity => activity.projectId === item.id).length} activities
              {item.deadline ? ' · Due ' + item.deadline : ''}</span>
              <div className="project-actions">
                {window.projectWindow && <button onClick={() => window.projectWindow?.(item.id)}>Open project<span className="visually-hidden"> {item.title}</span></button>}
                <button className="secondary" onClick={() => void window.workspace.openProjectFolder(item.id).catch(failure => setError(formatError(failure)))}>Open local folder<span className="visually-hidden"> {item.title}</span></button>
                <button className="secondary" disabled={busy} onClick={() => startProject(item)}>Edit<span className="visually-hidden"> {item.title}</span></button>
              </div>
            </footer>
          </li>)}
        </ul>}
      </section>
      <aside className="home-tools">
        {window.projectWindow && <form className="browser-search" action="https://www.google.com/search">
          <input name="q" aria-label="Search Google" placeholder="Search Google" type="search" required />
          <button className="secondary" aria-label="Submit Google search">↗</button>
        </form>}
        <section className="panel">
          <h2>Tools</h2>
          {([
            [window.activityTab ? 'Activities' : 'Office', 'Documents, spreadsheets, and presentations'],
            ['Ask AI', 'Work with project context'],
            ['Team sync', 'Connect to your team'],
          ] as const).map(([label, description]) =>
            <button key={label} className="tool-shortcut" onClick={() => navigate(label)}>
              <span><strong>{label}</strong><small>{description}</small></span><span aria-hidden="true">↗</span>
            </button>)}
        </section>
        {data.recent.length > 0 && <section className="panel activity">
          <h2>Recent activity</h2>
          <ul>{data.recent.slice(0, 5).map(entry => <li key={entry.id}>
            <span>{entry.subject}</span><time dateTime={entry.occurredAt}>{new Date(entry.occurredAt).toLocaleDateString()}</time>
          </li>)}</ul>
        </section>}
      </aside>
      </div>
      {editorOpen && <form className="panel editor" onSubmit={save} key={project?.id ?? 'new'}>
        <h2>{project ? 'Edit project' : 'New project'}</h2>
        <label>Title<input name="title" maxLength={120} required autoFocus defaultValue={project?.title} /></label>
        <label>Objective<textarea name="objective" maxLength={4000} rows={4} defaultValue={project?.objective} /></label>
        <label>Due date<input name="deadline" type="date" defaultValue={project?.deadline} /></label>
        <label>Status<select name="status" defaultValue={project?.status ?? statuses[0]}>{statuses.map(status => <option key={status}>{status}</option>)}</select></label>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="actions">
          <button className="secondary" type="button" disabled={busy} onClick={() => { setError(''); setProject(null); setEditorOpen(false) }}>Cancel</button>
          <button disabled={busy}>{project ? 'Save project' : 'Create project'}</button>
        </div>
      </form>}
    </main>}
    {error && !(section === 'Projects' && editorOpen) && <p className="workspace-error error" role="alert">{error}</p>}
    </div>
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
  const route = new URLSearchParams(location.search)
  if (route.has('activity')) {
    const project = data.projects.find(item => item.id === route.get('project'))
    const activity = data.activities.find(item => item.id === route.get('activity') && item.projectId === project?.id)
    return activity?.file && project
      ? <div className="shell" style={palette(data.organization?.branding ?? neutralBrand)} data-theme={data.organization?.branding.theme}>
        <ActivityDocument activity={activity} project={project} data={data} />
      </div>
      : <main className="startup" role="alert">This activity is unavailable.</main>
  }
  if (data.organization && window.activityTab) return <Workbench data={data} onChange={setData} style={palette(data.organization.branding)} />
  return data.organization ? <Projects data={data} onChange={setData} /> : <SetupWizard onReady={setData} />
}

createRoot(document.getElementById('root')!).render(<Application />)
