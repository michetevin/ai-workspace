import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import type { Workspace } from '../domain/contracts.ts'
import { readJson, writeJson } from './json-file.ts'

type Entry = { path: string; name: string }
function safeName(title: string) {
  const clean = title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').trim().slice(0,120).replace(/[. ]+$/,'')
  return !clean || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? '_' + clean : clean
}
function check(path: string, directory: boolean) {
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if (!stat) return false
  if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())) throw Error('Unsafe workspace path: '+path)
  return true
}

// Only move entries previously recorded by this profile. Never adopt a same-named user file.
export class DiskLayout {
  private entries: Record<string,Entry>
  private index: string
  private root: string
  private legacy: string
  constructor(root:string, legacy:string) {
    this.root=resolve(root)
    this.legacy=legacy
    this.index=join(legacy,'disk-layout.json')
    this.entries=(readJson(this.index) ?? {}) as Record<string,Entry>
  }
  refresh(data: Workspace) {
    if (!data.organization) return new Map<string,string>()
    mkdirSync(this.legacy,{recursive:true})
    check(this.legacy,true)
    mkdirSync(this.root,{recursive:true})
    check(this.root,true)
    const paths=new Map<string,string>([[data.organization.id,this.root]])
    const nodes=new Map<string,{parent:string;name:string;legacy?:string[]}>()
    for(const p of data.projects) if(p.id!==data.organization.id)
      nodes.set(p.id,{parent:p.parentId || data.organization.id,name:safeName(p.title)})
    for(const a of data.activities) {
      const ext=a.file ? extname(a.file.name) : ''
      const title=ext && a.title.toLowerCase().endsWith(ext.toLowerCase()) ? a.title.slice(0,-ext.length) : a.title
      nodes.set(a.id,{parent:a.parentActivityId || a.projectId,name:safeName(title)+ext,
        legacy:a.file ? [a.projectId,'files',a.id,a.file.name] : undefined})
    }
    const visiting=new Set<string>()
    const place=(id:string):string=>{
      const known=paths.get(id)
      if(known) return known
      const node=nodes.get(id)
      if(!node || visiting.has(id) || nodes.get(node.parent)?.legacy) throw Error('Missing folder or circular workspace path.')
      visiting.add(id)
      const parent=place(node.parent)
      const previous=this.entries[id]
      const old=previous && resolve(this.root,previous.path)
      if(old) {
        if(!old.startsWith(this.root+sep)) throw Error('Invalid workspace location.')
        let dir=dirname(old)
        while(dir!==this.root) { check(dir,true);dir=dirname(dir) }
        check(old,!node.legacy)
      }
      let dest=old
      if(!previous || previous.name!==node.name || dirname(old)!==parent) {
        const ext=node.legacy?extname(node.name):''
        const stem=node.name.slice(0,node.name.length-ext.length)
        dest=join(parent,node.name)
        for(let n=2;lstatSync(dest,{throwIfNoEntry:false}) && dest.toLowerCase()!==old?.toLowerCase();n++)
          dest=join(parent,stem+' ('+n+')'+ext)
        if(old && existsSync(old) && old!==dest) {
          renameSync(old,dest)
          const prefix=previous.path+sep
          for(const entry of Object.values(this.entries)) if(entry.path.startsWith(prefix))
            entry.path=join(relative(this.root,dest),entry.path.slice(prefix.length))
        }
        if(!node.legacy && !existsSync(dest)) mkdirSync(dest)
        if(!old && node.legacy) {
          let src=this.legacy
          for(const [i,part] of node.legacy.entries()){
            src=join(src,part)
            if(!check(src,i<3)) break
            if(i===3) copyFileSync(src,dest,constants.COPYFILE_EXCL)
          }
        }
        this.entries[id]={path:relative(this.root,dest),name:node.name}
        writeJson(this.index,this.entries)
      }
      if(!node.legacy && !check(dest,true)) mkdirSync(dest)
      paths.set(id,dest)
      visiting.delete(id)
      return dest
    }
    for(const id of nodes.keys()) place(id)
    return paths
  }
}
