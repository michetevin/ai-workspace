import { z } from 'zod'
import { sha256 } from './office.ts'
import { readSmallRequest, type Environment } from './worker.ts'

export const json = (value: unknown, status = 200) => Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}})
export const deny = (error: string,status: number) => json({error},status)
const hash = (s:string) => sha256(new TextEncoder().encode(s))
const token = z.string().regex(/^[A-Za-z0-9_-]{40,128}$/)
const email = z.email().max(254).transform(s=>s.toLowerCase())
export type Member = {hash:string;role:'read'|'write';admin:number;project:string;email:string}
export async function authorize(req:Request,env:Environment,team:string) {
  const credential = req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{40,128})$/)
  if (!credential) return null
  return env.DB.prepare(`SELECT m.token_hash AS hash,m.role,COALESCE(i.admin,0) AS admin,
    COALESCE(i.project,'') AS project,COALESCE(i.email,'') AS email FROM member m LEFT JOIN team_identity i
    ON i.team=m.team AND i.token_hash=m.token_hash WHERE m.team=? AND m.token_hash=?`).bind(team,await hash(credential[1])).first<Member>()
}
async function master(env:Environment) {
  if (!env.TEAM_KEY || !/^[a-f0-9]{64}$/.test(env.TEAM_KEY)) throw Error('Team AI encryption is unavailable.')
  return crypto.subtle.importKey('raw',Uint8Array.from(env.TEAM_KEY.match(/../g)!,v=>parseInt(v,16)),'AES-GCM',false,['encrypt','decrypt'])
}
export async function teamRoute(req:Request,env:Environment,team:string,action:string) {
  const m=await authorize(req,env,team)
  if(req.method==='GET' && action==='account') return m ? json({email:m.email,admin:!!m.admin,project:m.project,role:m.role}) : deny('Connect a team first.',401)
  if(req.method==='GET' && action==='members' && m?.admin) return json((await env.DB.prepare('SELECT email,role,project,admin FROM team_identity WHERE team=? ORDER BY email').bind(team).all()).results)
  if(req.method!=='POST') return deny('Unavailable.',405)
  const raw=await readSmallRequest(req)
  if (!raw) return deny('Request too large or empty.',400)
  let body
  try {body=JSON.parse(raw)}catch{return deny('Invalid JSON.',400)}
  if(action==='create' || action==='join') {
    const input=z.strictObject({email,code:token,memberHash:z.string().regex(/^[a-f0-9]{64}$/)}).parse(body)
    if(action==='create') {
      if(!env.TEAM_BOOTSTRAP || await hash(input.code)!==await hash(env.TEAM_BOOTSTRAP)) return deny('Invalid service setup code.',403)
      const row=await env.DB.prepare(`INSERT INTO team_identity SELECT ?,?,?,1,'','write'
        WHERE NOT EXISTS(SELECT 1 FROM member WHERE team=?) ON CONFLICT DO NOTHING RETURNING email`).bind(team,input.memberHash,input.email,team).first()
      return row ? json(row,201) : deny('That team ID is already in use.',409)
    }
    const row=await env.DB.prepare(`INSERT INTO team_identity SELECT team,?,?,0,project,role FROM team_invite
      WHERE team=? AND code_hash=? AND email=? AND expires>? ON CONFLICT DO NOTHING RETURNING email`).bind(input.memberHash,input.email,team,await hash(input.code),input.email,Date.now()).first()
    return row ? json(row,201) : deny('This invitation is expired, used or belongs to another email.',403)
  }
  if(!m) return deny('Connect a team first.',401)
  if(action==='ask') {
    const {prompt}=z.strictObject({prompt:z.string().min(1).max(28000)}).parse(body)
    const row=await env.DB.prepare('SELECT model,secret FROM team_provider WHERE team=?').bind(team).first<{model:string;secret:string}>()
    if(!row) return deny('Ask your administrator to configure the team AI provider.',409)
    const count=await env.DB.prepare(`INSERT INTO ai_usage VALUES(?,?,1) ON CONFLICT(team,day) DO UPDATE SET used=used+1 WHERE used<150 RETURNING used`).bind(team,new Date().toISOString().slice(0,10)).first()
    if(!count) return deny('The daily team limit of 150 requests is reached.',429)
    const packed=Uint8Array.from(atob(row.secret),c=>c.charCodeAt(0))
    const key=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:packed.slice(0,12),additionalData:new TextEncoder().encode(team)},await master(env),packed.slice(12)))
    const res=await fetch('https://api.openai.com/v1/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({model:row.model,max_completion_tokens:1800,messages:[{role:'user',content:prompt}]})})
    if(!res.ok) return deny('The team AI provider declined this request.',502)
    return json({answer:z.object({choices:z.array(z.object({message:z.object({content:z.string().max(24000)})})).min(1)}).parse(await res.json()).choices[0].message.content})
  }
  if(!m.admin) return deny('A team administrator is required.',403)
  if(action==='invite') {
    const data=z.strictObject({email,role:z.enum(['read','write']),project:z.union([z.uuid(),z.literal('')])}).parse(body)
    if(data.project && !await env.DB.prepare('SELECT 1 FROM shared_project WHERE team=? AND id=?').bind(team,data.project).first()) return deny('Sync the project first.',404)
    const code=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('')
    await env.DB.prepare('INSERT INTO team_invite VALUES(?,?,?,?,?,?) RETURNING email').bind(team,await hash(code),data.email,data.role,data.project,Date.now()+48*3600000).first()
    return json({code})
  }
  if(action==='remove') {
    const data=z.strictObject({email}).parse(body)
    return json({removed:!!await env.DB.prepare('DELETE FROM team_identity WHERE team=? AND email=? AND admin=0 RETURNING email').bind(team,data.email).first()})
  }
  if(action==='provider') {
    const data=z.strictObject({model:z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/),key:z.string().trim().min(10).max(4000)}).parse(body)
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(team)},await master(env),new TextEncoder().encode(data.key))
    const secret=btoa(String.fromCharCode(...iv,...new Uint8Array(encrypted)))
    await env.DB.prepare('INSERT INTO team_provider VALUES(?,?,?) ON CONFLICT(team) DO UPDATE SET model=excluded.model,secret=excluded.secret RETURNING team').bind(team,data.model,secret).first()
    return json({model:data.model})
  }
  return deny('Unavailable.',404)
}
