import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { WorkspaceStore } from '../storage/workspace.ts'
import type { ProjectFolders } from '../storage/project-folder.ts'
import { activityRecord, fileVersion, sharedActivityData, sharedReply } from './activities.ts'
import type { Activity } from '../domain/contracts.ts'

export type Transport=(path:string,method?:'GET'|'POST'|'PUT',body?:unknown)=>Promise<Response>
export async function syncActivities(team:string,project:string,canWrite:boolean,store:WorkspaceStore,folders:ProjectFolders,send:Transport) {
  const path='/activities/'+project
  const remote=new Map<string,z.infer<typeof activityRecord>>()
  let after=''
  for(;;) {
    const page=z.array(activityRecord).max(100).parse(await (await send(path+'?after='+after)).json())
    for(const item of page) {
      if(item.data.projectId!==project || remote.has(item.id)) throw Error('Invalid shared activity list.')
      remote.set(item.id,item)
    }
    if(page.length<100) break
    after=page[page.length-1].id
  }
  const snapshot=store.snapshot()
  const locals=new Map(snapshot.activities.filter(a=>a.projectId===project).map(a=>[a.id,a]))
  for(const id of new Set([...remote.keys(),...locals.keys()])) {
    const current=locals.get(id), shared=remote.get(id)
    const check=store.checkpoint(team,id)
    const base=path+'/'+id
    const data=current ? sharedActivityData.parse(Object.fromEntries(Object.entries(current).filter(([k])=>!['comments','version','id'].includes(k)))) : undefined
    if(shared && (!current || (shared.revision!==check.remote && current.version===check.local))) {
      check.local=store.receiveActivity(id,shared.data,current?.version ?? 0)
      check.remote=shared.revision
    } else if(current && data && (current.version!==check.local || !shared || shared.revision!==check.remote)) {
      if(shared && JSON.stringify(data)===JSON.stringify(shared.data)) {
        check.local=current.version;check.remote=shared.revision
      } else {
        if(!canWrite) continue
        if(shared && shared.revision!==check.remote) throw Error('Both copies of “'+current.title+'” changed. Local edits have been retained.')
        const accepted=await send(base,'PUT',{base:check.remote,data})
        check.remote=z.object({revision:z.int().positive()}).parse(await accepted.json()).revision
        check.local=current.version
      }
    }
    store.saveCheckpoint(team,id,check)
    const comments=z.array(sharedReply).max(500).parse(await (await send(base+'/comments')).json())
    const known=new Set(comments.map(c=>c.id))
    for(const c of comments) store.receiveReply(id,c)
    if(canWrite) for(const {id:replyId,text,at} of current?.comments ?? []) {
      if(!known.has(replyId)) await send(base+'/comments','POST',{id:replyId,text,at})
    }
  }
  // Resolve parent folders only after all remote metadata is present.
  const resolved=store.snapshot()
  folders.refresh(resolved)
  for(const {id,file} of resolved.activities.filter(a=>a.projectId===project)) {
    if(!remote.has(id) && !canWrite) continue
    const check=store.checkpoint(team,id)
    const base=path+'/'+id
    if(!file) continue
    const target={projectId:project,id}
    const workspace=store.snapshot()
    const sharedVersions=z.array(fileVersion).parse(await (await send(base+'/versions')).json())
    const head=sharedVersions[0]
    let local: {revision:string;content:string}|undefined
    try { local=await folders.readActivityFile(workspace,target) }
    catch(e) { if((e as NodeJS.ErrnoException).code!=='ENOENT') throw e }
    if(head && local?.revision===head.hash) {
      check.hash=head.hash;check.fileRevision=head.revision
    } else if(head && (!local || (local.revision===check.hash && head.revision!==check.fileRevision))) {
      const bytes=Buffer.from(await (await send(base+'/file?revision='+head.revision)).arrayBuffer())
      if(bytes.length>20*1024*1024 || createHash('sha256').update(bytes).digest('hex')!==head.hash) throw Error('The shared file checksum failed.')
      if(local) await folders.writeActivityFile(workspace,target,local.revision,bytes)
      else await folders.createActivityFile(workspace,target,file,bytes)
      check.hash=head.hash;check.fileRevision=head.revision
    } else if(local && canWrite) {
      if(head && head.revision!==check.fileRevision) throw Error('Two saved copies of “'+file.name+'” differ. The local file was kept. Recover a team revision from Version history.')
      const saved=await send(base+'/file?base='+check.fileRevision,'PUT',Buffer.from(local.content,'base64'))
      const accepted=z.object({revision:z.int().positive(),hash:z.string()}).parse(await saved.json())
      check.hash=accepted.hash;check.fileRevision=accepted.revision
    }
    store.saveCheckpoint(team,id,check)
  }
}
