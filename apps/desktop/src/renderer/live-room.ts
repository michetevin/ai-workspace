import * as Y from 'yjs'
import { z } from 'zod'
import { liveUpdate } from '../../../../packages/sync/activities.ts'

export type Surface={kind:'document';text:string}|{kind:'spreadsheet';cells:Record<string,string>}
const pageSchema=z.object({epoch:z.int().nonnegative(),updates:z.array(liveUpdate.extend({seq:z.int().positive()})).max(50)})
function encode(bytes:Uint8Array){return btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''))}
function decode(s:string){return Uint8Array.from(atob(s),c=>c.charCodeAt(0))}
function change(doc:Y.Doc,old:Surface,next:Surface) {
  if(old.kind==='document' && next.kind==='document'){
    let left=0,right=0
    while(left<old.text.length && left<next.text.length && old.text[left]===next.text[left])left++
    while(right<old.text.length-left && right<next.text.length-left && old.text[old.text.length-1-right]===next.text[next.text.length-1-right])right++
    const text=doc.getText('body')
    if(old.text.length-left-right)text.delete(left,old.text.length-left-right)
    if(next.text.length-left-right)text.insert(left,next.text.slice(left,next.text.length-right))
  }else if(old.kind==='spreadsheet' && next.kind==='spreadsheet'){
    const map=doc.getMap<string>('cells')
    for(const key of new Set([...Object.keys(old.cells),...Object.keys(next.cells)])) {
      if(old.cells[key]===next.cells[key])continue
      if(next.cells[key]===undefined)map.delete(key);else map.set(key,next.cells[key])
    }
  }
}
const empty=(kind:Surface['kind']):Surface=>kind==='document'?{kind,text:''}:{kind,cells:{}}
function surface(doc:Y.Doc,kind:Surface['kind']):Surface {
  return kind==='document'?{kind,text:doc.getText('body').toString()}:{kind,cells:doc.getMap<string>('cells').toJSON()}
}
type Exchange=(expected?:Surface,desired?:Surface)=>Promise<{applied:boolean;surface:Surface}>
export async function collaborate(target:{project:string;activity:string}, exchange:Exchange, signal:AbortSignal, status:(msg:string)=>void) {
  const api=window.workspaceTools
  const team=await api.syncStatus()
  if(!team)throw Error('Connect this PC under Team sync first.')
  const account=await api.team({action:'account'})
  const readOnly=account.role!=='write'
  const key='room:'+team.endpoint+'/'+team.team+'/'+target.project+'/'+target.activity
  const call=(op:Parameters<typeof api.room>[0]['action'],extra:object={})=>api.room({...target,action:op,...extra})
  let local=new Y.Doc(),after=0
  const initial=(await exchange()).surface
  let last=initial
  const first=pageSchema.parse(await call('read',{after:0}))
  const epoch=first.epoch
  const queueKey=key+'/'+epoch
  async function flush(){
    const queued=sessionStorage.getItem(queueKey)
    if(queued){await call('write',{epoch,update:liveUpdate.parse(JSON.parse(queued))});sessionStorage.removeItem(queueKey)}
  }
  await flush()
  if(!first.updates.length && !readOnly){
    const seed=new Y.Doc()
    seed.transact(()=>{seed.getMap('room').set('kind',initial.kind);change(seed,empty(initial.kind),initial)})
    const data=encode(Y.encodeStateAsUpdate(seed))
    if(data.length>24000)throw Error('This file exceeds the live-session starting size. File version sync remains available.')
    await call('write',{epoch,seed:true,update:{operation:crypto.randomUUID(),data}})
    seed.destroy()
  }
  let initialized=false
  try {
    while(!signal.aborted){
      try {
        await flush()
        const current=(await exchange()).surface
        if(signal.aborted)break
        if(initialized && !readOnly){
          const vector=Y.encodeStateVector(local)
          local.transact(()=>change(local,last,current))
          const delta=Y.encodeStateAsUpdate(local,vector)
          if(delta.length>2){
            const update={operation:crypto.randomUUID(),data:encode(delta)}
            liveUpdate.parse(update)
            sessionStorage.setItem(queueKey,JSON.stringify(update))
            last=current
            await flush()
          }
        }
        const candidate=new Y.Doc()
        try {
          Y.applyUpdate(candidate,Y.encodeStateAsUpdate(local))
          let cursor=after
          for(;;){
            const page=pageSchema.parse(await call('read',{after:cursor}))
            if(page.epoch!==epoch)throw Error('An earlier file version was restored. Close live editing and reopen the file.')
            for(const update of page.updates){Y.applyUpdate(candidate,decode(update.data));cursor=update.seq}
            if(page.updates.length<50)break
          }
          if(signal.aborted)break
          if(candidate.getMap('room').get('kind')===current.kind){
            const desired=surface(candidate,current.kind)
            const result=await exchange(current,desired)
            if(result.applied){
              Y.applyUpdate(local,Y.encodeStateAsUpdate(candidate,Y.encodeStateVector(local)))
              after=cursor;last=desired;initialized=true
              status(readOnly?'Viewing team edits':'Live · changes synced')
            }
          }else{status('Waiting for an editor to start the session')}
        }finally{candidate.destroy()}
      }catch(e){
        if(signal.aborted)break
        if(e instanceof Error && /[Rr]estor|exceeds|schema|read-only|access denied|Unauthorized/.test(e.message))throw e
        status('Live sync paused · '+(e instanceof Error?e.message:String(e)))
      }
      await new Promise(done=>setTimeout(done,1000))
    }
  } finally {local.destroy()}
}
