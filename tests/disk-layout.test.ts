import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { WorkspaceStore } from '../packages/storage/workspace.ts'
import { ProjectFolders } from '../packages/storage/project-folder.ts'
import { neutralBrand } from '../packages/branding/manifest.ts'

test('Home, project and activity folders mirror edits without replacing existing files',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'workspace-paths-'))
  const root=join(dir,'Home'),legacy=join(dir,'private')
  const folders=new ProjectFolders(legacy,root)
  const store=new WorkspaceStore(join(dir,'data.sqlite'),'0.6.0')
  try {
    const home=store.setup({name:'Lab',type:'Nonprofit',language:'en',region:'ZA',administrator:'Editor',
      email:'example@example.test',branding:neutralBrand}).organization!.id
    store.ensureHomeFiles()
    const p=store.addProject({title:'Planning',objective:'',status:'Planned',deadline:''}).projects.find(p=>p.id!==home)!
    const create=async(projectId:string,name:string,parentActivityId?:string)=>{
      const target={projectId,id:randomUUID()},file={name:name+'.ods',kind:'spreadsheet' as const}
      await folders.createActivityFile(store.snapshot(),target,file,Buffer.from('abc'),parentActivityId,name)
      store.addFileActivity(target.id,projectId,name,file,parentActivityId)
      return target
    }
    await create(home,'Budget')
    assert.equal(readFileSync(join(root,'Budget.ods'),'utf8'),'abc')
    await create(p.id,'Overview')
    const activity=store.saveActivity({projectId:p.id,title:'Design',category:store.snapshot().categories[0],
      description:'',assignee:'',deadline:'',link:'',status:'Planned',checklist:[]}).activities.find(a=>!a.file)!
    folders.refresh(store.snapshot())
    assert.ok(existsSync(join(root,'Planning','Design')))
    const file=await create(p.id,'Schedule',activity.id)
    const original=await folders.readActivityFile(store.snapshot(),file)
    folders.refresh(store.editProject({...p,title:'Launch'}))
    assert.equal(readFileSync(join(root,'Launch','Design','Schedule.ods'),'utf8'),'abc')
    assert.ok(existsSync(join(root,'Launch','Overview.ods')))
    const {comments,...edit}=store.snapshot().activities.find(a=>a.id===file.id)!
    const {file:metadata,...input}=edit
    writeFileSync(join(root,'Launch','Schedule.ods'),'unrelated')
    folders.refresh(store.saveActivity({...input,parentActivityId:undefined}))
    await folders.writeActivityFile(store.snapshot(),file,original.revision,Buffer.from('changed'))
    assert.equal(readFileSync(join(root,'Launch','Schedule (2).ods'),'utf8'),'changed')
    assert.equal(readFileSync(join(root,'Launch','Schedule.ods'),'utf8'),'unrelated')
    const old=randomUUID(),source=join(legacy,p.id,'files',old)
    mkdirSync(source,{recursive:true})
    writeFileSync(join(source,'Legacy.odt'),'old')
    const snapshot=store.addFileActivity(old,p.id,'Legacy',{name:'Legacy.odt',kind:'document'})
    new ProjectFolders(legacy,root).refresh(snapshot)
    assert.equal(readFileSync(join(root,'Launch','Legacy.odt'),'utf8'),'old')
    assert.equal(readFileSync(join(source,'Legacy.odt'),'utf8'),'old')
  } finally {store.close();rmSync(dir,{recursive:true,force:true})}
})
