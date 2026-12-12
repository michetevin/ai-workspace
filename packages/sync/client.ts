import { syncActivities } from './activity-client.ts'
import { account,type TeamTask } from './team.ts'
import { fileVersion,liveUpdate,roomTarget } from './activities.ts'
import type { ProjectFolders } from '../storage/project-folder.ts'
import { safeStorage } from 'electron'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { projectInput, type ProjectInput } from '../domain/contracts.ts'
import type { WorkspaceStore } from '../storage/workspace.ts'
import { readJson, writeJson } from '../storage/json-file.ts'
import {
  contentHash, documentName, documentVersion, fileLimit, nextSyncAction, officeSession, projectDocument,
  sharedDocument, sharedProject, syncConfig, type SharedDocument, type SharedProject, type SyncStatus,
} from './contract.ts'

const persistedSync = z.object({
  endpoint: z.string(), team: z.string(), automatic: z.boolean(), encrypted: z.string(),
  baseline: z.array(sharedProject).max(500),
  conflicts: z.array(z.object({ local: projectInput, remote: sharedProject })).max(500),
  lastSync: z.string().nullable(), error: z.string(),
})
type Saved = z.infer<typeof persistedSync>

function target(url: string) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash || parsed.search) {
    throw new Error('Use the HTTPS address of your team sync service.')
  }
  return parsed.href.replace(/\/$/, '')
}

export class ProjectSync {
  busy = false
  #next = 0
  #failures = 0

  constructor(private readonly path: string, private readonly store: WorkspaceStore,private readonly folders:ProjectFolders) {}

  status(): SyncStatus | null {
    const saved = this.#load()
    if (!saved) return null
    const known = new Map(saved.baseline.map(item => [item.id, item]))
    const snapshot = this.store.snapshot()
    const pending = snapshot.projects.filter(p => p.id !== snapshot.organization?.id).filter(({ id, version: _version, ...data }) =>
      nextSyncAction(data, known.get(id), known.get(id)) === 'send' ||
      nextSyncAction(data, known.get(id), known.get(id)) === 'conflict').length
    return { endpoint: saved.endpoint, team: saved.team, automatic: saved.automatic, hasToken: Boolean(saved.encrypted),
      lastSync: saved.lastSync, pending, conflicts: saved.conflicts, error: saved.error }
  }

  configure(raw: unknown) {
    if (this.busy) throw new Error('Wait for the active sync.')
    const { token, ...input } = syncConfig.parse(raw)
    const endpoint = target(input.endpoint)
    const previous = this.#load()
    const sameTeam = previous?.endpoint === endpoint && previous.team === input.team
    if (token && !safeStorage.isEncryptionAvailable()) throw new Error('Secure credential storage is unavailable.')
    const encrypted = token ? safeStorage.encryptString(token).toString('base64') : sameTeam ? previous.encrypted : ''
    if (!encrypted) throw new Error('Enter the member token for this workspace.')
    writeJson(this.path, {
      endpoint, team: input.team, automatic: input.automatic, encrypted,
      baseline: sameTeam ? previous.baseline : [],
      conflicts: sameTeam ? previous.conflicts : [],
      lastSync: sameTeam ? previous.lastSync : null, error: '',
    })
    this.#next = Date.now() + 60_000
    return this.status()
  }

  requestUpload(projectId: string) {
    if (projectId===this.store.snapshot().organization?.id || !this.#load()?.automatic) return
    this.#next = Math.min(this.#next, Date.now()+3000)
  }

  tick() {
    if (this.busy || Date.now() < this.#next || !this.store.ready()) return
    const saved = this.#load()
    if (saved?.automatic) void this.run().catch(() => {})
  }

  async run() {
    if (this.busy) throw new Error('A sync is already running.')
    const saved = this.#load()
    if (!saved) throw new Error('Add team connection details first.')
    this.busy = true
    try {
      const snapshot = this.store.snapshot()
      const identity = account.parse(await (await this.send('/team/account')).json())
      const projects = snapshot.projects.filter(p => p.id !== snapshot.organization?.id && (!identity.project || p.id===identity.project))
      if (projects.length > 500) throw new Error('This service supports up to 500 shared projects per workspace.')
      const remote = new Map((await this.#get(saved)).map(record => [record.id, record]))
      const baseline = new Map(saved.baseline.map(record => [record.id, record]))
      const local = new Map(projects.map(({ id, version: _version, ...data }) => [id, data]))
      const ids = new Set([...local.keys(), ...remote.keys()])
      if (ids.size > 500) throw new Error('Combining the local and team lists would exceed the 500-project limit.')
      saved.conflicts = []
      for (const id of ids) {
        const draft = local.get(id)
        let latest = remote.get(id)
        const before = baseline.get(id)
        if(identity.role==='read' && !latest) continue
        const action = nextSyncAction(draft, latest, before)
        if (action === 'missing') throw new Error('The team is missing a previously synced project. Check for a service restore.')
        if (action === 'receive' && latest) this.store.applySharedProject(id, latest.data)
        if (action === 'send' && draft) {
          if(identity.role==='read') continue
          const response = await this.#put(saved, id, draft, latest?.revision ?? 0)
          if (response.conflict) {
            saved.conflicts.push({ local: draft, remote: response.record })
            continue
          }
          latest = response.record
        }
        if (action === 'conflict' && latest && draft) {
          saved.conflicts.push({ local: draft, remote: latest })
          continue
        }
        if (latest) baseline.set(id, latest)
      }
      saved.baseline = Array.from(baseline.values())
      for (const id of baseline.keys()) {
        if ((!identity.project || id===identity.project) && !saved.conflicts.some(c=>c.remote.id===id)) {
          await syncActivities(saved.endpoint+'/'+saved.team,id,identity.role==='write',this.store,this.folders,this.send.bind(this))
        }
      }
      saved.lastSync = new Date().toISOString()
      saved.error = ''
      this.#failures = 0
      writeJson(this.path, saved)
    } catch (error) {
      this.#failures += 1
      saved.error = error instanceof Error ? error.message : 'Sync could not connect.'
      writeJson(this.path, saved)
      throw error
    } finally {
      this.busy = false
      this.#next = Date.now() + Math.min(300_000, 45_000 * 2 ** this.#failures)
    }
    return this.status()
  }

  async resolve(raw: unknown) {
    const { id, use } = z.strictObject({ id: z.uuid(), use: z.enum(['local', 'remote']) }).parse(raw)
    if (this.busy) throw new Error('Wait for the active sync.')
    const saved = this.#load()
    const conflict = saved?.conflicts.find(item => item.remote.id === id)
    if (!saved || !conflict) throw new Error('Refresh and review the conflict again.')
    this.busy = true
    try {
      const latest = (await this.#get(saved)).find(item => item.id === id)
      if (!latest || latest.revision !== conflict.remote.revision) throw new Error('The shared project changed. Sync before resolving.')
      let accepted = latest
      if (use === 'local') {
        const current = this.store.snapshot().projects.find(item => item.id === id)
        if (!current) throw new Error('The local project is unavailable.')
        const { id: _id, version: _version, ...draft } = current
        if (JSON.stringify(draft) !== JSON.stringify(conflict.local)) throw new Error('The local project changed. Sync before resolving.')
        const response = await this.#put(saved, id, draft, latest.revision)
        if (response.conflict) throw new Error('The shared project changed. Sync before resolving.')
        accepted = response.record
      } else {
        const current = this.store.snapshot().projects.find(item => item.id === id)
        if (!current) throw new Error('The local project is unavailable.')
        const { id: _id, version: _version, ...draft } = current
        if (JSON.stringify(draft) !== JSON.stringify(conflict.local)) throw new Error('The local project changed. Sync before resolving.')
        this.store.applySharedProject(id, latest.data)
        this.folders.refresh(this.store.snapshot())
      }
      saved.baseline = [...saved.baseline.filter(item => item.id !== id), accepted]
      saved.conflicts = saved.conflicts.filter(item => item.remote.id !== id)
      writeJson(this.path, saved)
      return this.status()
    } finally { this.busy = false }
  }

  #load() { const data = readJson(this.path); return data === undefined ? null : persistedSync.parse(data) }

  async send(path:string,method:'GET'|'PUT'|'POST'='GET',body?:unknown) {
    const saved=this.#load()
    if(!saved) throw Error('Connect a team in Team sync first.')
    const binary=Buffer.isBuffer(body)
    const response=await fetch(saved.endpoint+'/v1/'+saved.team+path,{method,redirect:'error',signal:AbortSignal.timeout(60000),
      headers:{authorization:'Bearer '+safeStorage.decryptString(Buffer.from(saved.encrypted,'base64')),'content-type':binary?'application/octet-stream':'application/json'},
      body:body===undefined ? undefined : binary ? new Uint8Array(body as Buffer) : JSON.stringify(body)})
    if(!response.ok) {
      const message=await responseBytes(response,4096).then(b=>JSON.parse(b.toString()).error).catch(()=>undefined)
      throw Error(typeof message==='string'?message:'Team service returned HTTP '+response.status+'.')
    }
    return response
  }

  async teamTask(input:TeamTask) {
    const action=z.enum(['account','members','invite','remove','provider']).parse(input.action)
    const {action:_action,...data}=input
    return (await this.send('/team/'+action,action==='account'||action==='members'?'GET':'POST',Object.keys(data).length?data:undefined)).json()
  }

  async room(raw:unknown) {
    const request=roomTarget.extend({action:z.enum(['read','write','versions','restore']),after:z.int().nonnegative().optional(),base:z.int().nonnegative().optional(),revision:z.int().positive().optional(),update:liveUpdate.optional(),seed:z.boolean().optional(),epoch:z.int().nonnegative().optional()}).parse(raw)
    const {project,activity,action}=request
    const path='/activities/'+project+'/'+activity
    if(action==='versions') return z.array(fileVersion).parse(await (await this.send(path+'/versions')).json())
    if(action==='restore') return (await this.send(path+'/restore?base='+request.base+'&revision='+request.revision,'POST',{})).json()
    if(action==='write') return (await this.send(path+'/live?epoch='+(request.epoch ?? 0)+(request.seed?'&seed=1':''),'POST',liveUpdate.parse(request.update))).json()
    return (await this.send(path+'/live?after='+(request.after ?? 0))).json()
  }

  async teamAsk(prompt:string) {
    return z.object({answer:z.string()}).parse(await (await this.send('/team/ask','POST',{prompt})).json()).answer
  }

  async documents() {
    const res = await this.#files('/files', 'GET')
    return z.array(sharedDocument).max(1000).parse(JSON.parse((await responseBytes(res, 600_000)).toString('utf8')))
  }

  async shareFile(name: string, bytes: Buffer) {
    documentName.parse(name)
    if (!bytes.length || bytes.length > fileLimit) throw new Error('Choose a document under 20 MB.')
    const hash = createHash('sha256').update(bytes).digest('hex')
    const res = await this.#files('/files/' + hash, 'PUT', bytes, name)
    const accepted = sharedDocument.parse(JSON.parse((await responseBytes(res, 20_000)).toString('utf8')))
    if (accepted.hash !== hash || accepted.size !== bytes.length) throw new Error('The shared document checksum did not match.')
    return accepted
  }

  async receiveFile(hash: string): Promise<{ metadata: SharedDocument; bytes: Buffer }> {
    contentHash.parse(hash)
    const metadata = (await this.documents()).find(item => item.hash === hash)
    if (!metadata) throw new Error('The shared document is unavailable.')
    const result = await this.#files('/files/' + hash, 'GET')
    const bytes = await responseBytes(result, fileLimit)
    if (bytes.length !== metadata.size || createHash('sha256').update(bytes).digest('hex') !== hash) {
      throw new Error('The shared document checksum did not match.')
    }
    return { metadata, bytes }
  }

  async projectDocuments(project: string) {
    const res = await this.#files('/collaboration/' + project, 'GET')
    return z.array(projectDocument).max(200).parse(JSON.parse((await responseBytes(res, 300_000)).toString('utf8')))
  }

  async publishDocument(project: string, name: string, bytes: Buffer) {
    const res = await this.#files('/collaboration/' + project, 'POST', bytes, name)
    return projectDocument.parse(JSON.parse((await responseBytes(res, 20_000)).toString('utf8')))
  }

  async documentVersions(project: string, id: string) {
    const res = await this.#files('/collaboration/' + project + '/' + id + '/versions', 'GET')
    return z.array(documentVersion).max(100).parse(JSON.parse((await responseBytes(res, 200_000)).toString('utf8')))
  }

  async documentSession(project: string, id: string) {
    const res = await this.#files('/collaboration/' + project + '/' + id + '/session', 'POST')
    return officeSession.parse(JSON.parse((await responseBytes(res, 20_000)).toString('utf8')))
  }

  async #files(path: string, method: 'GET' | 'PUT' | 'POST', bytes?: Buffer, name?: string) {
    const saved = this.#load()
    if (!saved) throw new Error('Connect a team first.')
    const headers: Record<string, string> = {
      authorization: 'Bearer ' + safeStorage.decryptString(Buffer.from(saved.encrypted, 'base64')),
    }
    if (name) headers['x-document-name'] = encodeURIComponent(name)
    if (bytes) headers['content-type'] = 'application/octet-stream'
    let response: Response
    try {
      response = await fetch(saved.endpoint + '/v1/' + saved.team + path, {
        method, headers, body: bytes ? new Uint8Array(bytes) : undefined, redirect: 'error', signal: AbortSignal.timeout(90_000),
      })
    } catch { throw new Error('Shared file storage is unavailable.') }
    if (!response.ok) {
      const data = await responseBytes(response, 4000).then(body => JSON.parse(body.toString('utf8'))).catch(() => null)
      const parsed = z.object({ error: z.string().max(200) }).safeParse(data)
      throw new Error(parsed.success ? parsed.data.error : 'Shared file storage returned HTTP ' + response.status + '.')
    }
    return response
  }

  async #request(saved: Saved, path: string, method: 'GET' | 'PUT', data?: unknown) {
    const token = safeStorage.decryptString(Buffer.from(saved.encrypted, 'base64'))
    try {
      return await fetch(saved.endpoint + '/v1/' + saved.team + '/projects' + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: method === 'PUT' ? JSON.stringify(data) : undefined,
      })
    } catch { throw new Error('Team sync is unavailable. Local edits are still saved.') }
  }

  async #get(saved: Saved) {
    const response = await this.#request(saved, '', 'GET')
    if (!response.ok) throw new Error('Team sync returned HTTP ' + response.status + '.')
    const body = await responseBytes(response, 4_000_000)
    return z.array(sharedProject).max(500).parse(JSON.parse(body.toString('utf8')))
  }

  async #put(saved: Saved, id: string, data: ProjectInput, baseRevision: number) {
    const response = await this.#request(saved, '/' + id, 'PUT', { data, baseRevision })
    if (!response.ok && response.status !== 409) throw new Error('Team sync returned HTTP ' + response.status + '.')
    const record = sharedProject.parse(JSON.parse((await responseBytes(response, 32_000)).toString('utf8')))
    if (record.id !== id) throw new Error('The team returned an unexpected project ID.')
    return { record, conflict: response.status === 409 }
  }
}

async function responseBytes(response: Response, maximum: number) {
  if (!response.body) throw new Error('The service returned an empty response.')
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) return Buffer.concat(parts, length)
      length += next.value.byteLength
      if (length > maximum) throw new Error('The team response exceeds the size limit.')
      parts.push(next.value)
    }
  } finally { await reader.cancel().catch(() => {}) }
}
