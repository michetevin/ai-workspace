import { z } from 'zod'
import { statuses,officeKind,type Workspace,type WorkspaceApi } from '../domain/contracts.ts'
const ref=z.union([z.uuid(),z.string().regex(/^step[1-9][0-9]?$/)])
const title=z.string().trim().min(1).max(120)
const parent={project:ref.optional(),folder:ref.optional()}
const fields={title:title.optional(),status:z.enum(statuses).optional(),deadline:z.union([z.iso.date(),z.literal('')]).optional()}
const command=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('project'),title,objective:z.string().max(4000).optional(),parent:ref.optional()}),
  z.strictObject({action:z.literal('editProject'),id:ref,...fields,objective:z.string().max(4000).optional()}),
  z.strictObject({action:z.literal('activity'),...parent,title,description:z.string().max(6000).optional(),assignee:title.optional()}),
  z.strictObject({action:z.literal('editActivity'),id:ref,...fields,description:z.string().max(6000).optional(),assignee:title.optional(),checklist:z.array(z.object({title,complete:z.boolean()})).max(50).optional()}),
  z.strictObject({action:z.literal('file'),...parent,title,kind:officeKind,rows:z.array(z.array(z.string().max(1500)).max(40)).max(120).optional()}),
  z.strictObject({action:z.literal('comment'),id:ref,text:z.string().trim().min(1).max(4000)}),
])
export const actionPlan=z.object({steps:z.array(command).min(1).max(15)})
export type ActionPlan=z.infer<typeof actionPlan>
export const planProtocol=JSON.stringify(z.toJSONSchema(actionPlan))
export function parsePlan(answer:string) {
  const clean=answer.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'')
  try {return actionPlan.parse(JSON.parse(clean))}catch{throw Error('The provider returned an invalid action plan. No changes were applied.')}
}
export async function applyPlan(plan:ActionPlan,api:WorkspaceApi,initial:Workspace,scope?:string,folder?:string) {
  let data=initial
  const ids=new Map<string,string>()
  const resolve=(value:string|undefined)=>value?.startsWith('step') ? ids.get(value) ?? (()=>{throw Error('Unknown step reference.')})() : value
  const permitted=new Set(scope?[scope]:data.projects.map(p=>p.id))
  const result:string[]=[]
  for(const [index,step] of actionPlan.parse(plan).steps.entries()){
    try{
      const project=(value?:string)=>{
        const id=resolve(value) ?? scope ?? data.organization!.id
        if(scope && !permitted.has(id)) throw Error('Choose a project in the selected context.')
        return id
      }
      let created:string|undefined
      if(step.action==='project'){
        const parentId=step.parent||scope?project(step.parent):undefined
        const before=new Set(data.projects.map(p=>p.id))
        data=await api.addProject({title:step.title,parentId,objective:step.objective??'',deadline:'',status:'Planned'})
        created=data.projects.find(p=>!before.has(p.id))!.id;permitted.add(created)
      }else if(step.action==='editProject'){
        const p=data.projects.find(p=>p.id===project(step.id));if(!p)throw Error('Project unavailable.')
        const {action,id,...fields}=step
        data=await api.editProject({...p,...fields});created=p.id
      }else if(step.action==='file'){
        const p=project(step.project)
        const item=await api.createFileActivity({mode:'create',projectId:p,parentActivityId:resolve(step.folder)??(p===scope?folder:undefined),title:step.title,kind:step.kind,rows:step.rows})
        if(!item)throw Error('File creation canceled.');created=item.id;data=item.data
      }else if(step.action==='activity'){
        const projectId=project(step.project)
        if(projectId===data.organization!.id)data=await api.homeFiles()
        const before=new Set(data.activities.map(a=>a.id))
        data=await api.saveActivity({projectId,parentActivityId:resolve(step.folder)??(projectId===scope?folder:undefined),title:step.title,description:step.description??'',assignee:step.assignee??'',status:'Planned',deadline:'',link:'',checklist:[],category:data.categories[0]})
        created=data.activities.find(a=>!before.has(a.id))!.id
      }else{
        const item=data.activities.find(a=>a.id===resolve(step.id));if(!item)throw Error('Activity unavailable.')
        project(item.projectId)
        if(step.action==='comment')data=await api.addComment({id:item.id,text:step.text})
        else {const {file,comments,...a}=item;const {action,id,...fields}=step;data=await api.saveActivity({...a,...fields})}
        created=item.id
      }
      if(created)ids.set('step'+(index+1),created)
      result.push((index+1)+'. '+step.action+' completed')
    }catch(error){throw Error(result.length+' of '+plan.steps.length+' actions completed. Step '+(index+1)+': '+(error instanceof Error?error.message:String(error)))}
  }
  return result.join('\n')
}
