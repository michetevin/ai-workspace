import { z } from 'zod'
import { sharedActivityData,liveUpdate,sharedReply } from '../../packages/sync/activities.ts'
import { authorize,deny,json } from './team.ts'
import { readFile,readSmallRequest,type Environment } from './worker.ts'
import { sha256 } from './office.ts'

export async function activityRoute(req:Request,env:Environment,team:string,project:string,id?:string,action?:string) {
  const member=await authorize(req,env,team)
  if(!member) return deny('Connect a team first.',401)
  if(member.project && member.project!==project) return deny('Project access denied.',403)
  if(req.method!=='GET' && member.role!=='write') return deny('This project is read-only.',403)
  if(!await env.DB.prepare('SELECT 1 FROM shared_project WHERE team=? AND id=?').bind(team,project).first()) return deny('Sync the project first.',404)
  const ids=[team,project,id ?? '']
  const params=new URL(req.url).searchParams
  const body=async()=>JSON.parse(await readSmallRequest(req) ?? 'null')
  if(!id && req.method==='GET') {
    const rows=await env.DB.prepare('SELECT id,revision,data FROM activity_record WHERE team=? AND project=? AND id>? ORDER BY id LIMIT 100').bind(team,project,params.get('after') ?? '').all<{id:string;revision:number;data:string}>()
    return json(rows.results.map(r=>({...r,data:JSON.parse(r.data)})))
  }
  if(!id) return deny('Activity required.',400)
  const record=await env.DB.prepare('SELECT revision,data FROM activity_record WHERE team=? AND project=? AND id=?').bind(...ids).first<{revision:number;data:string}>()
  if(!action && req.method==='PUT') {
    const {data,base}=z.object({data:sharedActivityData,base:z.int().nonnegative()}).parse(await body())
    if(data.projectId!==project || data.parentActivityId===id) return deny('Invalid activity folder.',400)
    const encoded=JSON.stringify(data)
    if(record?.data===encoded) return json({revision:record.revision})
    const row=base===0 ? await env.DB.prepare('INSERT INTO activity_record VALUES(?,?,?,1,?) ON CONFLICT DO NOTHING RETURNING revision').bind(...ids,encoded).first() :
      await env.DB.prepare('UPDATE activity_record SET revision=revision+1,data=? WHERE team=? AND project=? AND id=? AND revision=? RETURNING revision').bind(encoded,...ids,base).first()
    return row ? json(row) : deny('The activity has newer team changes.',409)
  }
  if(!record) return deny('Sync this activity first.',404)
  const actor=member.email || 'Member '+member.hash.slice(0,12)
  if(action==='comments') {
    if(req.method==='GET') return json((await env.DB.prepare('SELECT id,author,text,at FROM activity_reply WHERE team=? AND project=? AND activity=? ORDER BY at,id LIMIT 501').bind(...ids).all()).results)
    if(req.method==='POST') {
      const reply=sharedReply.omit({author:true}).parse(await body())
      await env.DB.prepare(`INSERT INTO activity_reply SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM activity_reply WHERE team=? AND project=? AND activity=?)<500 ON CONFLICT DO NOTHING RETURNING id`).bind(...ids,reply.id,actor,reply.text,reply.at,...ids).first()
      const saved=await env.DB.prepare('SELECT id,author,text,at FROM activity_reply WHERE team=? AND project=? AND activity=? AND id=?').bind(...ids,reply.id).first()
      return saved ? json(saved) : deny('Comment limit reached.',409)
    }
  }
  if(!JSON.parse(record.data).file) return deny('This activity has no document.',404)
  if(action==='live') {
    const epoch=(await env.DB.prepare('SELECT epoch FROM live_epoch WHERE team=? AND project=? AND activity=?').bind(...ids).first<{epoch:number}>())?.epoch ?? 0
    if(req.method==='GET') return json({epoch,updates:(await env.DB.prepare('SELECT seq,operation,data FROM live_edit WHERE team=? AND project=? AND activity=? AND seq>? ORDER BY seq LIMIT 50').bind(...ids,Number(params.get('after')) || 0).all()).results})
    if(req.method==='POST') {
      const op=liveUpdate.parse(await body())
      if(epoch!==Number(params.get('epoch'))) return deny('Version restored. Reopen the document before editing.',409)
      const inserted=await env.DB.prepare(`INSERT INTO live_edit(team,project,activity,operation,data,author) SELECT ?,?,?,?,?,?
        WHERE (?=0 OR NOT EXISTS(SELECT 1 FROM live_edit WHERE team=? AND project=? AND activity=?))
        AND COALESCE((SELECT epoch FROM live_epoch WHERE team=? AND project=? AND activity=?),0)=? ON CONFLICT DO NOTHING RETURNING seq`)
        .bind(...ids,op.operation,op.data,actor,params.has('seed')?1:0,...ids,...ids,epoch).first()
      return json({accepted:!!inserted})
    }
  }
  if(!env.FILES) return deny('File storage unavailable.',503)
  const where=' FROM activity_version WHERE team=? AND project=? AND activity=?'
  const latest=await env.DB.prepare('SELECT revision,hash'+where+' ORDER BY revision DESC LIMIT 1').bind(...ids).first<{revision:number;hash:string}>()
  if(action==='versions' && req.method==='GET') return json((await env.DB.prepare('SELECT revision,hash,saved_by,saved_at'+where+' ORDER BY revision DESC LIMIT 100').bind(...ids).all()).results)
  const getVersion=(revision:number)=>env.DB.prepare('SELECT hash'+where+' AND revision=?').bind(...ids,revision).first<{hash:string}>()
  const objectKey=(hash:string)=>team+'/activities/'+project+'/'+hash
  if(action==='file' && req.method==='GET') {
    const version=params.has('revision') ? await getVersion(Number(params.get('revision'))) : latest
    if(!version) return deny('File unavailable.',404)
    const obj=await env.FILES.get(objectKey(version.hash))
    return obj ? new Response(obj.body,{headers:{'cache-control':'no-store','content-type':'application/octet-stream','x-document-hash':version.hash}}) : deny('Stored version unavailable.',503)
  }
  if((action==='file' && req.method==='PUT') || (action==='restore' && req.method==='POST')) {
    const base=z.coerce.number().int().nonnegative().parse(params.get('base'))
    let digest:string
    if(action==='restore') {
      const version=await getVersion(z.coerce.number().int().positive().parse(params.get('revision')))
      if(!version) return deny('Version unavailable.',404)
      digest=version.hash
    } else {
      const bytes=await readFile(req)
      if(!bytes || bytes[0]!==80 || bytes[1]!==75 || bytes[2]!==3 || bytes[3]!==4) return deny('Choose an Office document under 20 MB.',400)
      digest=await sha256(bytes)
      if(latest?.hash===digest) return json(latest)
      if(base!==(latest?.revision ?? 0)) return deny('A newer version is available.',409)
      await env.FILES.put(objectKey(digest),bytes,{onlyIf:{etagDoesNotMatch:'*'}})
    }
    const row=await env.DB.prepare('INSERT INTO activity_version SELECT ?,?,?,?,?,?,? WHERE (SELECT COALESCE(MAX(revision),0)'+where+')=? ON CONFLICT DO NOTHING RETURNING revision,hash').bind(...ids,base+1,digest,new Date().toISOString(),actor,...ids,base).first()
    if(row && action==='restore') await env.DB.prepare('INSERT INTO restored_version VALUES(?,?,?,?) RETURNING revision').bind(...ids,base+1).first()
    return row ? json(row) : deny('A newer version is available.',409)
  }
  return deny('Unavailable.',405)
}
