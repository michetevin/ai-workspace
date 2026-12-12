import { useEffect,useState } from 'react'
import type { Workspace } from '../../../../packages/domain/contracts.ts'
import type { SyncStatus } from '../../../../packages/sync/contract.ts'
import type { Account } from '../../../../packages/sync/team.ts'

export function TeamSettings({state,onConnect}:{state:SyncStatus|null;onConnect:(s:SyncStatus|null)=>void}) {
  const api=window.workspaceTools
  const [mode,setMode]=useState<'create'|'join'>('join')
  const [info,setInfo]=useState<Account|null>(null)
  const [projects,setProjects]=useState<Workspace['projects']>([])
  const [members,setMembers]=useState<Array<Account>>([])
  const [invitation,setInvitation]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  async function run(job:()=>Promise<void>) {
    setBusy(true);setMessage('')
    try {await job()} catch(e) {setMessage(e instanceof Error?e.message:String(e))} finally{setBusy(false)}
  }
  async function refresh(){
    if(!state) return
    const user=await api.team({action:'account'}) as Account
    setInfo(user)
    if(user.admin) setMembers(await api.team({action:'members'}))
    const w=await window.workspace.snapshot()
    setProjects(w.projects.filter(p=>p.id!==w.organization?.id))
  }
  useEffect(()=>{void run(refresh)},[state?.team,state?.endpoint])
  return <section className="panel"><h2>{state?'Your team':'Set up team sync'}</h2>
    {!state && <><div className="actions">{(['join','create'] as const).map(action=><button type="button" key={action} className={mode===action?'':'secondary'} onClick={()=>setMode(action)}>{action==='join'?'Join a team':'Create a team'}</button>)}</div>
    <p>{mode==='join'?'Paste the invitation your administrator sent you, then enter the invited email address.':'Use the Worker address and service setup code from your Cloudflare deployment. Choose a team ID to share with colleagues.'}</p>
    <form key={mode} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(async()=>{
      let endpoint=String(f.get('endpoint')),team=String(f.get('team')),code=String(f.get('code'))
      if(mode==='join'){const u=new URL(String(f.get('invitation')));endpoint=u.origin; const p=new URLSearchParams(u.hash.slice(1));team=p.get('team')??'';code=p.get('code')??''}
      const connected=await api.enroll({mode,endpoint,team,code,email:String(f.get('email'))})
      onConnect(connected);setMessage('Connected. Choose Sync now to exchange projects and activities.')
    })}}>
    {mode==='join'?<label>Invitation<input name="invitation" required autoComplete="off"/></label>:<>
      <label>Worker address<input type="url" name="endpoint" required placeholder="https://your-worker.workers.dev"/></label>
      <label>Team ID<input name="team" required pattern="[a-z0-9][a-z0-9-]{1,63}"/></label>
      <label>Service setup code<input type="password" name="code" required/></label></>}
    <label>Your email<input name="email" type="email" required/></label>
    <p>Team sync shares projects, activities, comments and their Office files. Home’s My files folder stays on this computer.</p>
    <button disabled={busy}>{mode==='join'?'Join team':'Create team'}</button></form></>}
    {state && info && <p>{info.email || 'Token member'} · {info.admin?'Administrator':info.role==='read'?'Viewer':'Editor'} · {state.team}</p>}
    {info?.admin && <>
      <h3>Invite a member</h3><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(async()=>{
        const result=await api.team({action:'invite',email:String(f.get('email')),role:f.get('role')==='read'?'read':'write',project:String(f.get('project'))})
        setInvitation(state!.endpoint+'/#'+new URLSearchParams({team:state!.team,code:result.code}).toString())
      })}}><div className="form-grid"><label>Member email<input type="email" name="email" required/></label><label>Access<select name="role"><option value="write">Can edit</option><option value="read">Can view</option></select></label>
      <label>Projects<select name="project"><option value="">All team projects</option>{projects.map(p=><option value={p.id} key={p.id}>{p.title}</option>)}</select></label></div>
      <button disabled={busy}>Create invitation</button></form>
      {invitation && <label>Send this invitation privately. It expires in 48 hours.<input readOnly value={invitation} onFocus={e=>e.target.select()}/></label>}
      <h3>Members</h3><button className="secondary" disabled={busy} onClick={()=>void run(refresh)}>Refresh members</button>
      {members.map(m=><p key={m.email}>{m.email} · {m.admin?'Administrator':m.role==='write'?'Editor':'Viewer'} {m.project && ' · '+(projects.find(p=>p.id===m.project)?.title ?? 'One project')} {!m.admin && <button className="secondary" disabled={busy} onClick={()=>void run(async()=>{await api.team({action:'remove',email:m.email});await refresh()})}>Remove access</button>}</p>)}
      <h3>Team AI</h3><p>Members can choose the team provider in Ask AI. The Worker keeps the OpenAI key encrypted and limits the team to 150 requests a day.</p>
      <form onSubmit={e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form);void run(async()=>{await api.team({action:'provider',model:String(f.get('model')),key:String(f.get('key'))});form.reset();setMessage('Team provider saved.')})}}>
      <div className="form-grid"><label>Model<input name="model" required placeholder="Model ID"/></label><label>OpenAI API key<input name="key" type="password" autoComplete="off" required/></label></div><button disabled={busy}>Save team provider</button></form>
    </>}
    {message && <p role="status">{message}</p>}
  </section>
}
