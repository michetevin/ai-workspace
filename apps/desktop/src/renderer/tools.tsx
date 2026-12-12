import { applyPlan,parsePlan,type ActionPlan } from '../../../../packages/ai/actions.ts'
import { TeamSettings } from './team-settings.tsx'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import type { Project, Workspace } from '../../../../packages/domain/contracts.ts'
import type { SharedDocument, SyncInput, SyncStatus } from '../../../../packages/sync/contract.ts'
import type { UpdateStatus } from '../../../../packages/updates/updates.ts'
import {
  providers, type BrowserCommand, type BrowserState, type FileResult,
  type ImageOptions, type OfficeStatus, type ProviderInput, type ToolApi,
} from '../../../../packages/domain/tools.ts'

declare global { interface Window { workspaceTools: ToolApi } }
const tools = window.workspaceTools

function useJob() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function run<T>(action: () => Promise<T>) {
    setError('')
    setBusy(true)
    try { return await action() }
    catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(failure))
      return undefined
    } finally { setBusy(false) }
  }
  return { error, busy, run }
}

export function BrowserPage() {
  const [state, setState] = useState<BrowserState | null>(null)
  const [address, setAddress] = useState('')
  const [list, setList] = useState<'bookmarks' | 'history' | 'downloads'>('bookmarks')
  const region = useRef<HTMLDivElement>(null)
  const active = state?.tabs.find(tab => tab.id === state.active)
  const { run, error } = useJob()

  useEffect(() => {
    const stop = tools.browserChanged(setState)
    void run(() => tools.browser({ operation: 'state' })).then(value => { if (value) setState(value) })
    return stop
  }, [])
  useEffect(() => setAddress(active?.url ?? ''), [active?.id, active?.url])
  useLayoutEffect(() => {
    const node = region.current
    if (!node) return
    const sync = () => {
      const box = node.getBoundingClientRect()
      const x = Math.round(Math.max(0, box.left))
      const y = Math.round(Math.max(0, box.top))
      void tools.browser({ operation: 'show', bounds: {
        x, y, width: Math.max(0, Math.round(Math.min(innerWidth, box.right)) - x),
        height: Math.max(0, Math.round(Math.min(innerHeight, box.bottom)) - y),
      } }).catch(() => {})
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(node)
    window.addEventListener('resize', sync)
    window.addEventListener('scroll', sync, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', sync)
      window.removeEventListener('scroll', sync, true)
      void tools.browser({ operation: 'show', bounds: null }).catch(() => {})
    }
  }, [])

  async function command(input: BrowserCommand) {
    const result = await run(() => tools.browser(input))
    if (result) setState(result)
  }
  return <main className="browser-page">
    <div className="browser-tabs" aria-label="Browser tabs">
      {state?.tabs.map(tab => <div className="browser-tab" key={tab.id}>
        <button className="secondary" type="button" aria-pressed={tab.id === state.active} onClick={() => void command({ operation: 'select', tabId: tab.id })}>{tab.title}</button>
        <button className="secondary" type="button" aria-label={'Close ' + tab.title} onClick={() => void command({ operation: 'close', tabId: tab.id })}>×</button>
      </div>)}
      <button className="secondary" type="button" onClick={() => void command({ operation: 'add' })}>New tab</button>
    </div>
    <form className="browser-controls" onSubmit={event => { event.preventDefault(); void command({ operation: 'navigate', url: address }) }}>
      <button className="secondary" type="button" disabled={!state?.back} aria-label="Back" onClick={() => void command({ operation: 'action', action: 'back' })}>←</button>
      <button className="secondary" type="button" disabled={!state?.forward} aria-label="Forward" onClick={() => void command({ operation: 'action', action: 'forward' })}>→</button>
      <button className="secondary" type="button" disabled={!active?.url} onClick={() => void command({ operation: 'action', action: 'reload' })}>Reload</button>
      <input aria-label="Web address" placeholder="https://example.org" value={address} required onChange={event => setAddress(event.target.value)} />
      <button>Go</button>
      <button className="secondary" type="button" disabled={!active?.url}
        aria-pressed={state?.bookmarks.some(site => site.url === active?.url)}
        onClick={() => void command({ operation: 'action', action: 'bookmark' })}>Bookmark</button>
    </form>
    {(error || active?.error) && <p className="error" role="alert">{error || active?.error}</p>}
    <div className="browser-columns">
      <aside className="panel browser-list">
        <label>Browser library<select value={list} onChange={event => setList(event.target.value as typeof list)}>
          <option value="bookmarks">Bookmarks</option><option value="history">History</option><option value="downloads">Downloads</option>
        </select></label>
        {list === 'downloads' ? state?.downloads.map((item, index) => <p key={index}>{item.name}<br /><small>{item.state}</small></p>)
          : state?.[list].map(site => <button className="secondary" type="button" key={site.url}
            title={site.url} onClick={() => void command({ operation: 'navigate', url: site.url })}>{site.title || site.url}</button>)}
      </aside>
      <div ref={region} className="browser-surface">{!active?.url && <p>Enter a web address to start browsing.</p>}</div>
    </div>
  </main>
}

export function OfficePage({ projectId }: { projectId?: string }) {
  const [ready, setReady] = useState(false)
  const [files, setFiles] = useState<OfficeStatus[]>([])
  const [connected, setConnected] = useState(false)
  const [shared, setShared] = useState<SharedDocument[]>([])
  const [notice, setNotice] = useState('')
  const [documents, setDocuments] = useState<Awaited<ReturnType<ToolApi['projectDocuments']>>>([])
  const [history, setHistory] = useState<{ id: string; entries: Awaited<ReturnType<ToolApi['documentVersions']>> }>()
  const openTab = window.officeTab
  const { run, busy, error } = useJob()
  async function reload() { setFiles(await tools.officeFiles()) }
  useEffect(() => { void run(async () => {
    setReady((await tools.runtimes()).office)
    setConnected(Boolean(await tools.syncStatus()))
    await reload()
  }) }, [])
  return <main className="tool-page">
    <div className="section-title"><h1>Office library</h1>
      <button disabled={busy || !ready} onClick={() => void run(async () => { if (await tools.importOffice()) await reload() })}>Import document</button>
    </div>
    {projectId && <form className="panel" onSubmit={event => {
      event.preventDefault()
      const form = event.currentTarget
      const data = new FormData(form)
      const title = String(data.get('title'))
      const kind = String(data.get('kind')) as 'document' | 'spreadsheet' | 'presentation'
      void run(async () => {
        const file = await tools.createProjectOffice({ projectId, title, kind, publish: data.has('publish') })
        setNotice(file.name + ' saved to the local project folder.' + (file.error ? ' ' + file.error : ''))
        form.reset()
        if (file.published && openTab) {
          const published = file.published
          setDocuments(current => [...current, published])
          await openTab(await tools.documentSession(projectId, published.id))
        }
      })
    }}>
      <h2>New project file</h2>
      <div className="form-grid">
        <label>File name<input name="title" required maxLength={90} placeholder="Quarterly plan" /></label>
        <label>Format<select name="kind" defaultValue="spreadsheet">
          <option value="spreadsheet">Spreadsheet</option><option value="document">Document</option>
          <option value="presentation">Presentation</option>
        </select></label>
      </div>
      {connected && openTab && <label className="inline-check"><input name="publish" type="checkbox" />Share with the project team and open in a tab</label>}
      <div className="actions"><button disabled={busy}>Create file</button></div>
    </form>}
    {!ready && <p>The bundled LibreOffice runtime is required.</p>}
    {files.length === 0 && <p className="empty">Import a document, spreadsheet, or presentation.</p>}
    <ul className="project-list">{files.map(file => <li className="panel" key={file.id}>
      <h2>{file.name}</h2><p>{file.versions} saved versions</p>
      <div className="tool-actions">
        <button disabled={!ready || busy} onClick={() => void run(async () => { await tools.openOffice(file.id); await reload() })}>Edit in LibreOffice</button>
        <button className="secondary" disabled={busy} onClick={() => void run(async () => { setFiles(await tools.officeVersion(file.id)); setNotice('Document version saved.') })}>Save a version</button>
        <button className="secondary" disabled={!ready || busy} onClick={() => void run(async () => { if (await tools.exportPdf(file.id)) setNotice('PDF exported.') })}>Export PDF</button>
        {connected && projectId && openTab && /\.(?:ods|xlsx|odt|docx|odp|pptx)$/i.test(file.name) &&
          <button className="secondary" disabled={busy} onClick={() => void run(async () => {
            const doc = await tools.publishDocument(projectId, file.id)
            setDocuments(current => [...current, doc])
            setNotice('Document available to the project team.')
          })}>Publish to project</button>}
        {connected && <button className="secondary" disabled={busy} onClick={() => void run(async () => {
          await tools.shareOffice(file.id)
          setNotice('A version of this file was shared with your team.')
        })}>Share current version</button>}
      </div>
    </li>)}</ul>
    {connected && projectId && openTab && <section className="panel activity-editor">
      <h2>Collaborative documents</h2>
      <button className="secondary" disabled={busy} onClick={() => void run(async () => {
        setDocuments(await tools.projectDocuments(projectId))
      })}>Refresh project documents</button>
      <ul className="project-list">{documents.map(file => <li key={file.id} className="panel">
        <h3>{file.name}</h3>
        <div className="tool-actions">
          <button disabled={busy} onClick={() => void run(async () => {
            await openTab(await tools.documentSession(projectId, file.id))
          })}>Open editor tab</button>
          <button className="secondary" disabled={busy} onClick={() => void run(async () => {
            setHistory({ id: file.id, entries: await tools.documentVersions(projectId, file.id) })
          })}>Version history</button>
        </div>
        {history?.id === file.id && <ul>{history.entries.map(version => <li key={version.revision}>
          {version.revision} · {version.savedBy} · {new Date(version.savedAt).toLocaleString()}
        </li>)}</ul>}
      </li>)}</ul>
    </section>}
    {connected && <section className="panel activity-editor">
      <h2>Team document versions</h2>
      <p>Shared files are saved as separate local copies.</p>
      <button className="secondary" disabled={busy} onClick={() => void run(async () => setShared(await tools.sharedOffice()))}>Refresh team files</button>
      <ul className="project-list">{shared.map(file => <li className="tool-actions" key={file.hash}>
        <span>{file.name} · {new Date(file.addedAt).toLocaleString()}</span>
        <button className="secondary" disabled={busy} onClick={() => void run(async () => {
          await tools.receiveOffice(file.hash)
          await reload()
          setNotice('Shared copy saved to the office library.')
        })}>Save a local copy</button>
      </li>)}</ul>
    </section>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </main>
}

const imageDefaults: ImageOptions = { format: 'jpeg', width: 1920, height: 1080, fit: 'contain', quality: 90, contrast: 1, sharpness: 1 }

export function MediaPage() {
  const [settings, setSettings] = useState(imageDefaults)
  const [runtime, setRuntime] = useState({ image: false, ffmpeg: false })
  const [results, setResults] = useState<FileResult[]>([])
  const [notice, setNotice] = useState('')
  const { run, busy, error } = useJob()
  useEffect(() => { void run(async () => setRuntime(await tools.runtimes())) }, [])
  async function batch(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    setResults((await run(() => tools.batchImages(settings))) ?? [])
  }
  return <main className="tool-page">
    <h1>Media tools</h1>
    <form className="panel" onSubmit={event => void batch(event)}>
      <h2>Bulk photo editor</h2>
      <div className="form-grid">
        <label>Output format<select value={settings.format} onChange={event => setSettings({ ...settings, format: event.target.value as ImageOptions['format'] })}>
          <option value="jpeg">JPEG</option><option value="png">PNG</option><option value="webp">WebP</option>
        </select></label>
        <label>Resize mode<select value={settings.fit} onChange={event => setSettings({ ...settings, fit: event.target.value as ImageOptions['fit'] })}>
          <option value="contain">Fit within dimensions</option><option value="crop">Crop to dimensions</option>
        </select></label>
        {([['width', 'Width in pixels', 1, 8192, 1], ['height', 'Height in pixels', 1, 8192, 1],
          ['quality', 'Quality / compression', 1, 100, 1], ['contrast', 'Contrast', 0.5, 2, 0.1],
          ['sharpness', 'Sharpness', 0, 3, 0.1]] as const).map(([key, label, min, max, step]) =>
          <label key={key}>{label}<input type="number" min={min} max={max} step={step} required value={Number.isNaN(settings[key]) ? '' : settings[key]}
            onChange={event => setSettings({ ...settings, [key]: event.target.valueAsNumber })} /></label>)}
      </div>
      <div className="actions"><button disabled={busy || !runtime.image}>Choose images and process</button></div>
      {!runtime.image && <p>The bundled Python and Pillow runtime is required.</p>}
      {results.length > 0 && <ul aria-label="Batch results">{results.map((item, index) => <li key={index}>{item.name} · {item.success ? 'Saved' : item.reason}</li>)}</ul>}
    </form>
    <section className="panel">
      <h2>Video and audio conversion</h2>
      <div className="tool-actions">{(['mp4', 'wav'] as const).map(profile =>
        <button className="secondary" key={profile} disabled={busy || !runtime.ffmpeg}
          onClick={() => void run(async () => { if (await tools.convertMedia(profile)) setNotice('Converted file saved.') })}>
          Convert to {profile.toUpperCase()}
        </button>)}</div>
      {!runtime.ffmpeg && <p>The bundled FFmpeg runtime is required.</p>}
    </section>
    {busy && <p role="status">Working…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </main>
}

const initialProvider: ProviderInput = { provider: 'Gemini', endpoint: '', model: '', key: '', dailyRequests: 20, outputTokens: 1024 }

export function AssistantPage({ projects, initialProjectId, folderId, draft = '' }: { projects: Project[]; initialProjectId?: string; folderId?: string; draft?: string }) {
  const [settings, setSettings] = useState(initialProvider)
  const [configured, setConfigured] = useState(false)
  const [hasKey, setHasKey] = useState(false)
  const [prompt, setPrompt] = useState(draft)
  const [useTeam,setUseTeam]=useState(false)
  const [connected,setConnected]=useState(false)
  const [planned,setPlanned]=useState<ActionPlan>()
  useEffect(()=>{void tools.syncStatus().then(state=>{setConnected(!!state);if(state)void tools.provider().then(p=>{if(!p)setUseTeam(true)})}).catch(()=>{})},[])
  const [projectId, setProjectId] = useState(initialProjectId ?? '')
  const [answer, setAnswer] = useState('')
  const [notice, setNotice] = useState('')
  const { run, busy, error } = useJob()
  useEffect(() => {
    void run(async () => {
      const saved = await tools.provider()
      if (!saved) return
      const { hasKey, usedToday, ...config } = saved
      setSettings({ ...config, key: '' })
      setHasKey(hasKey)
      setConfigured(true)
      setNotice(usedToday + ' requests used today.')
      if (draft) {
        const response = await tools.ask({ prompt: draft, projectId: initialProjectId, activityId: folderId })
        setAnswer(response)
      }
    })
  }, [])
  async function save(event: FormEvent) {
    event.preventDefault()
    const saved = await run(() => tools.saveProvider(settings))
    if (saved) {
      setConfigured(true)
      setHasKey(saved.hasKey)
      setSettings({ ...settings, key: '' })
      setNotice('Provider saved.')
    }
  }
  return <main className="tool-page">
    <h1>Ask AI</h1>
    <form className="panel" onSubmit={event => {
      event.preventDefault()
      void run(() => tools.ask({ prompt,team:useTeam, projectId: projectId || undefined, activityId: projectId === initialProjectId ? folderId : undefined })).then(result => { if (result) setAnswer(result) })
    }}>
      {connected && <label>Provider<select value={useTeam?'team':'personal'} onChange={e=>{setUseTeam(e.target.value==='team');setPlanned(undefined)}}><option value="personal">Personal provider</option><option value="team">Team provider</option></select></label>}
      <label>Question or instruction<textarea rows={4} value={prompt} maxLength={12_000} required onChange={event => {setPrompt(event.target.value);setPlanned(undefined)}} /></label>
      <label>Project context to share<select value={projectId} onChange={event => {setProjectId(event.target.value);setPlanned(undefined)}}>
        <option value="">No project context</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select></label>
      <p>Your question and any selected project context are sent to the configured provider.</p>
      <div className="actions"><button disabled={busy || (!configured && !useTeam)}>Send question</button>
        <button type="button" className="secondary" disabled={busy || !prompt.trim() || (!configured && !useTeam)} onClick={()=>void run(async()=>{
          setPlanned(undefined);setAnswer('');setPlanned(parsePlan(await tools.ask({prompt,plan:true,team:useTeam,projectId:projectId||undefined,activityId:projectId===initialProjectId?folderId:undefined})))
        })}>Plan workspace actions</button></div>
      {planned && <section><h3>Review changes</h3><ol>{planned.steps.map((step,i)=><li key={i}><strong>{step.action}</strong> {Object.entries(step).filter(([k])=>k!=='action').map(([k,v])=><div key={k}>{k} · {typeof v==='string'?v:JSON.stringify(v)}</div>)}</li>)}</ol>
        <button type="button" disabled={busy} onClick={()=>void run(async()=>{const plan=planned;setPlanned(undefined);setAnswer(await applyPlan(plan,window.workspace,await window.workspace.snapshot(),projectId||undefined,projectId===initialProjectId?folderId:undefined))})}>Apply these changes</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>setPlanned(undefined)}>Discard</button></section>}
      {answer && <div className="ai-answer" aria-live="polite">{answer}</div>}
    </form>
    <form className="panel" onSubmit={event => void save(event)}>
      <h2>AI provider</h2>
      <div className="form-grid">
        <label>Provider<select value={settings.provider} onChange={event => setSettings({
          ...settings, provider: event.target.value as ProviderInput['provider'], endpoint: '', model: '', key: '',
        })}>{providers.map(provider => <option key={provider}>{provider}</option>)}</select></label>
        <label>Model<input value={settings.model} maxLength={120} required onChange={event => setSettings({ ...settings, model: event.target.value })} /></label>
        <label>Endpoint<input value={settings.endpoint} maxLength={500} placeholder="Use provider default" onChange={event => setSettings({ ...settings, endpoint: event.target.value })} /></label>
        <label>API key<input type="password" value={settings.key} maxLength={4096} placeholder={hasKey ? 'Saved for the configured provider' : undefined}
          onChange={event => setSettings({ ...settings, key: event.target.value })} /></label>
        <label>Requests per day<input type="number" min={1} max={500} required value={settings.dailyRequests || ''} onChange={event => setSettings({ ...settings, dailyRequests: event.target.valueAsNumber })} /></label>
        <label>Max response tokens<input type="number" min={32} max={4096} required value={settings.outputTokens || ''} onChange={event => setSettings({ ...settings, outputTokens: event.target.valueAsNumber })} /></label>
      </div>
      <div className="actions">
        <button className="secondary" type="button" disabled={!configured || busy} onClick={() => void run(async () => { await tools.testProvider(); setNotice('Connection succeeded.') })}>Test saved connection</button>
        <button disabled={busy}>Save provider</button>
      </div>
    </form>
    {busy && <p role="status">Working…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </main>
}

export function UpdatesPage() {
  const [state, setState] = useState<UpdateStatus | null>(null)
  const [notice, setNotice] = useState('')
  const { run, busy, error } = useJob()
  useEffect(() => {
    const refresh = () => { void tools.updates().then(setState).catch(() => {}) }
    refresh()
    const timer = setInterval(refresh, 1500)
    return () => clearInterval(timer)
  }, [])
  async function update(command: Parameters<ToolApi['update']>[0]) {
    await run(async () => {
      setState(await tools.update(command))
      if (command === 'later') setNotice('Update reminder deferred for 24 hours.')
    })
  }
  return <main className="tool-page">
    <h1>Settings</h1>
    <section className="panel">
      <h2>Updates</h2>
      {state && <>
        <p>Installed {state.installed} · {state.latest ? 'Latest ' + state.latest : 'No update version available'}</p>
        <label>Update channel<select value={state.channel} disabled={busy || state.phase === 'disabled'}
          onChange={event => void update(event.target.value === 'beta' ? 'beta' : 'stable')}>
          <option value="stable">Stable</option><option value="beta">Beta</option>
        </select></label>
        <p role="status">{state.detail || state.phase}</p>
        {state.phase === 'downloading' && <progress max={100} value={state.progress} aria-label="Download progress" />}
        {state.notes && <div className="ai-answer">{state.notes}</div>}
        <div className="tool-actions">
          <button className="secondary" disabled={busy || ['disabled', 'downloading', 'downloaded'].includes(state.phase)} onClick={() => void update('check')}>Check for updates</button>
          <button disabled={busy || state.phase !== 'available'} onClick={() => void update('download')}>Download update</button>
          <button disabled={busy || state.phase !== 'downloaded'} onClick={() => void update('install')}>Install and restart</button>
          <button className="secondary" disabled={state.phase === 'disabled'} onClick={() => void update('later')}>Remind me later</button>
        </div>
      </>}
    </section>
    <section className="panel">
      <h2>Local database backup</h2>
      <p>Includes organization settings, projects, activities, and audit history. Store document copies separately.</p>
      <button disabled={busy} onClick={() => void run(async () => { if (await tools.backup()) setNotice('Database backup saved and verified.') })}>Save backup</button>
    </section>
    {notice && <p role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </main>
}

export function SyncPage({ onChange }: { onChange: (data: Workspace) => void }) {
  const [form, setForm] = useState<SyncInput>({ endpoint: '', team: '', token: '', automatic: false })
  const [state, setState] = useState<SyncStatus | null>(null)
  const { run, busy, error } = useJob()
  useEffect(() => {
    void run(async () => {
      const config = await tools.syncStatus()
      if (config) {
        setForm({ endpoint: config.endpoint, team: config.team, automatic: config.automatic, token: '' })
        setState(config)
      }
    })
    const timer = setInterval(() => { void tools.syncStatus().then(setState).catch(() => {}) }, 15_000)
    return () => clearInterval(timer)
  }, [])
  async function pull(operation: () => Promise<SyncStatus | null>) {
    await run(async () => {
      try { setState(await operation()) }
      finally { onChange(await window.workspace.snapshot()) }
    })
  }
  return <main className="tool-page">
    <div className="section-title"><h1>Team sync</h1>
      <button disabled={!state || busy} onClick={() => void pull(() => tools.syncNow())}>Sync now</button>
    </div>
    <p>{state ? (state.lastSync ? 'Last sync ' + new Date(state.lastSync).toLocaleString() : 'Ready to sync') + ' · ' + state.pending + ' local changes' : 'Local workspace'}</p>
    <TeamSettings state={state} onConnect={s=>{setState(s);if(s)setForm({endpoint:s.endpoint,team:s.team,automatic:s.automatic,token:''})}}/>
    {state?.error && <p className="error" role="status">{state.error}</p>}
    {state?.conflicts.map(conflict => <section className="panel" key={conflict.remote.id}>
      <h2>Project conflict</h2>
      <div className="form-grid">
        {[['Local', conflict.local], ['Team', conflict.remote.data]].map(([label, data]) => {
          const project = data as typeof conflict.local
          return <div key={label as string}><strong>{label as string}</strong><h3>{project.title}</h3>
            <p>{project.objective}</p><p>{project.status} {project.deadline}</p></div>
        })}
      </div>
      <div className="tool-actions">
        <button className="secondary" disabled={busy} onClick={() => void pull(() => tools.syncResolve({ id: conflict.remote.id, use: 'local' }))}>Keep local project</button>
        <button className="secondary" disabled={busy} onClick={() => void pull(() => tools.syncResolve({ id: conflict.remote.id, use: 'remote' }))}>Use team project</button>
      </div>
    </section>)}
    <form className="panel" onSubmit={event => {
      event.preventDefault()
      void run(() => tools.syncConfigure(form)).then(result => {
        if (result) { setState(result); setForm({ ...form, token: '' }) }
      })
    }}>
      <h2>Manual connection</h2>
      <p>Use this option if your administrator issued a member token.</p>
      <label>Worker URL<input type="url" required value={form.endpoint} onChange={event => setForm({ ...form, endpoint: event.target.value })} /></label>
      <label>Team ID<input required value={form.team} onChange={event => setForm({ ...form, team: event.target.value })} /></label>
      <label>Member token<input type="password" maxLength={128} value={form.token} placeholder={state?.hasToken ? 'Token stored securely' : undefined}
        onChange={event => setForm({ ...form, token: event.target.value })} /></label>
      <label className="inline-check"><input type="checkbox" checked={form.automatic} onChange={event => setForm({ ...form, automatic: event.target.checked })} />Sync projects in the background</label>
      <div className="actions"><button disabled={busy}>Save connection</button></div>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
  </main>
}
