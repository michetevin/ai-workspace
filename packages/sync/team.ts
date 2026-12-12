import { z } from 'zod'
import { createHash,randomBytes } from 'node:crypto'
import { syncConfig } from './contract.ts'
export const account = z.object({email:z.string(),admin:z.boolean(),project:z.string(),role:z.enum(['read','write'])})
export const enrollInput=syncConfig.pick({endpoint:true,team:true}).extend({mode:z.enum(['create','join']),email:z.email(),code:z.string().regex(/^[A-Za-z0-9_-]{40,128}$/)})
export type Enrollment=z.infer<typeof enrollInput>
export type Account=z.infer<typeof account>
export type TeamTask = {action:'account'|'members'} | {action:'invite';email:string;role:'read'|'write';project:string} | {action:'remove';email:string} | {action:'provider';model:string;key:string}
export async function connectTeam(raw:unknown,configure:(input:unknown)=>unknown) {
  const input=enrollInput.parse(raw)
  const token=randomBytes(32).toString('hex')
  const endpoint=new URL(input.endpoint)
  if(endpoint.protocol!=='https:' || endpoint.username || endpoint.password || endpoint.hash || endpoint.search || endpoint.pathname!=='/') throw Error('Enter the HTTPS Worker origin.')
  const response=await fetch(endpoint.origin+'/v1/'+input.team+'/team/'+input.mode,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{'content-type':'application/json'},body:JSON.stringify({email:input.email,code:input.code,memberHash:createHash('sha256').update(token).digest('hex')})})
  if(!response.ok) throw Error((await response.json()).error || 'Team connection failed.')
  return configure({team:input.team,endpoint:endpoint.origin,token,automatic:true})
}
