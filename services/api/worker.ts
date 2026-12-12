import { activityRoute } from './activities.ts'
import { z } from 'zod'
import { contentHash, documentName, fileLimit, sharedDocument, sharedProject, writeProject } from '../../packages/sync/contract.ts'
import { authorize, teamRoute } from './team.ts'
import { collaboration, editorAvailable, officeRequest } from './office.ts'

export interface Statement {
  bind(...args: Array<string | number>): Statement
  first<T>(): Promise<T | null>
  all<T>(): Promise<{ results: T[] }>
}
export interface Environment {
  TEAM_BOOTSTRAP?: string
  TEAM_KEY?: string
  COLLABORA_EDITOR_URL?: string
  DB: { prepare(sql: string): Statement }
  FILES?: {
    get(key: string): Promise<{ body: ReadableStream<Uint8Array> } | null>
    put(key: string, value: Uint8Array, options: { onlyIf: { etagDoesNotMatch: string } }): Promise<unknown>
  }
}
type Row = { id: string; revision: number; data: string }
const protectedJson = (value: unknown, status = 200) => Response.json(value, {
  status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
})
const record = (row: Row) => sharedProject.parse({ ...row, data: JSON.parse(row.data) })

export default {
  async fetch(request: Request, env: Environment) {
    const path = new URL(request.url).pathname
    const activities = /^\/v1\/([a-z0-9][a-z0-9-]{1,63})\/activities\/([0-9a-f-]{36})(?:\/([0-9a-f-]{36})(?:\/(comments|file|versions|restore|live))?)?$/.exec(path)
    if (activities) {
      try { return await activityRoute(request,env,activities[1],activities[2],activities[3],activities[4]) }
      catch(e) { return protectedJson({error:'Unable to process activity request.'},e instanceof z.ZodError || e instanceof SyntaxError ? 400 : 503) }
    }
    const teamPath = /^\/v1\/([a-z0-9][a-z0-9-]{1,63})\/team\/(create|join|invite|remove|account|members|provider|ask)$/.exec(path)
    if (teamPath) {
      try {return await teamRoute(request,env,teamPath[1],teamPath[2])}
      catch (e) {return protectedJson({error:e instanceof z.ZodError ? 'Check the form values.' : 'Team service unavailable.'},e instanceof z.ZodError ? 400 : 503)}
    }
    const office = /^\/wopi\/files\/([0-9a-f-]{36})(\/contents)?$/.exec(path)
    const projectFiles = /^\/v1\/([a-z0-9][a-z0-9-]{1,63})\/collaboration\/([0-9a-f-]{36})(?:\/([0-9a-f-]{36})(?:\/(versions|session))?)?$/.exec(path)
    const route = /^\/v1\/([a-z0-9][a-z0-9-]{1,63})\/(projects|files)(?:\/([0-9a-f-]{36,64}))?$/.exec(path)
    if (office || projectFiles) {
      try {
        if (!editorAvailable(env)) return protectedJson({ error: 'The collaborative editor is unavailable.' }, 503)
        if (office) return await officeRequest(request, env, office[1], Boolean(office[2]))
        const [, team, project, id, action] = projectFiles!
        const member = await authorize(request, env, team)
        if (!member) return protectedJson({ error: 'Unauthorized.' }, 401)
        if (member.project && member.project !== project) return protectedJson({error:'Project access denied.'},403)
        return await collaboration(request, env, { team, project, id, action, member })
      } catch {
        return protectedJson({ error: 'Collaborative storage is unavailable.' }, 503)
      }
    }
    if (!route) return protectedJson({ error: 'Route unavailable.' }, 404)
    const [, team, resource, id] = route
    try {
      const member = await authorize(request, env, team)
      if (!member) return protectedJson({ error: 'Unauthorized.' }, 401)
      if (member.project && (resource === 'files' || (id && id !== member.project))) return protectedJson({error:'Project access denied.'},403)
      if (resource === 'files') return await documents(request, env, team, member.role, id)
      if (request.method === 'GET' && !id) {
        const results = await env.DB.prepare(`SELECT id, revision, data FROM shared_project WHERE team=? AND (?=\'\' OR id=?) ORDER BY id LIMIT 501`).bind(team, member.project, member.project).all<Row>()
        if (results.results.length > 500) return protectedJson({ error: 'Workspace exceeds the project limit.' }, 413)
        return protectedJson(results.results.map(record))
      }
      if (request.method !== 'PUT' || !id || !z.uuid().safeParse(id).success) return protectedJson({ error: 'Unsupported operation.' }, 405)
      if (member.role !== 'write') return protectedJson({ error: 'This member has read access.' }, 403)
      if (!request.headers.get('content-type')?.startsWith('application/json')) return protectedJson({ error: 'JSON is required.' }, 415)
      const body = await readSmallRequest(request)
      if (body === null) return protectedJson({ error: 'Invalid project payload.' }, 400)
      let input: unknown
      try { input = JSON.parse(body) } catch { return protectedJson({ error: 'Invalid project payload.' }, 400) }
      const parsed = writeProject.safeParse(input)
      if (!parsed.success) return protectedJson({ error: 'Invalid project payload.' }, 400)
      const { baseRevision, data } = parsed.data
      const json = JSON.stringify(data)
      const changed = baseRevision === 0
        ? await env.DB.prepare(`
            INSERT INTO shared_project(team,id,revision,data)
            SELECT ?,?,1,? WHERE (SELECT count(*) FROM shared_project WHERE team=?) < 500
            ON CONFLICT(team,id) DO NOTHING RETURNING id,revision,data
          `).bind(team, id, json, team).first<Row>()
        : await env.DB.prepare(`
            UPDATE shared_project SET data=?, revision=revision+1
            WHERE team=? AND id=? AND revision=? RETURNING id,revision,data
          `).bind(json, team, id, baseRevision).first<Row>()
      if (changed) return protectedJson(record(changed))
      const current = await env.DB.prepare('SELECT id, revision, data FROM shared_project WHERE team=? AND id=?').bind(team, id).first<Row>()
      if (current) return protectedJson(record(current), current.data === json ? 200 : 409)
      return protectedJson({ error: 'Project unavailable or workspace limit reached.' }, 404)
    } catch {
      return protectedJson({ error: 'Team storage is unavailable.' }, 503)
    }
  },
}

async function documents(request: Request, env: Environment, team: string, role: string, hash?: string) {
  if (!env.FILES) return protectedJson({ error: 'Shared files are unavailable.' }, 503)
  const fields = 'SELECT hash,name,size,addedAt FROM shared_document WHERE team=?'
  if (request.method === 'GET' && !hash) {
    const rows = await env.DB.prepare(fields + ' ORDER BY addedAt DESC LIMIT 1000').bind(team).all()
    return protectedJson(rows.results.map(row => sharedDocument.parse(row)))
  }
  if (!hash || !contentHash.safeParse(hash).success) return protectedJson({ error: 'Invalid file ID.' }, 400)
  const key = team + '/' + hash
  const find = () => env.DB.prepare(fields + ' AND hash=?').bind(team, hash).first()
  if (request.method === 'GET') {
    const meta = await find()
    if (!meta) return protectedJson({ error: 'Document unavailable.' }, 404)
    const object = await env.FILES.get(key)
    if (!object) return protectedJson({ error: 'Stored document is unavailable.' }, 503)
    return new Response(object.body, { headers: { 'content-type': 'application/octet-stream',
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
  }
  if (request.method !== 'PUT') return protectedJson({ error: 'Unsupported operation.' }, 405)
  if (role !== 'write') return protectedJson({ error: 'This member has read access.' }, 403)
  let name: string
  try { name = documentName.parse(decodeURIComponent(request.headers.get('x-document-name') ?? '')) }
  catch { return protectedJson({ error: 'Invalid document name.' }, 400) }
  const body = await readFile(request)
  if (!body) return protectedJson({ error: 'Choose a supported document under 20 MB.' }, 413)
  const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', body))
  if (Array.from(actual, value => value.toString(16).padStart(2, '0')).join('') !== hash) {
    return protectedJson({ error: 'Document checksum did not match.' }, 400)
  }
  const existing = await find()
  if (existing) return protectedJson(sharedDocument.parse(existing))
  const count = await env.DB.prepare('SELECT count(*) AS total FROM shared_document WHERE team=?').bind(team).first<{total: number}>()
  if ((count?.total ?? 0) >= 1000) return protectedJson({ error: 'Shared document limit reached.' }, 413)
  await env.FILES.put(key, body, { onlyIf: { etagDoesNotMatch: '*' } })
  await env.DB.prepare(`
    INSERT INTO shared_document(team,hash,name,size,addedAt) VALUES (?,?,?,?,?)
    ON CONFLICT(team,hash) DO NOTHING RETURNING hash
  `).bind(team, hash, name, body.byteLength, new Date().toISOString()).first()
  return protectedJson(sharedDocument.parse(await find()))
}

export async function readFile(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > fileLimit) return null
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > fileLimit) return null
      chunks.push(next.value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return size ? bytes : null
}

export async function readSmallRequest(request: Request) {
  if (!request.body) return null
  const reader = request.body.getReader()
  let total = 0
  let contents = ''
  const decoder = new TextDecoder()
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) return contents + decoder.decode()
      total += next.value.byteLength
      if (total > 30_000) return null
      contents += decoder.decode(next.value, { stream: true })
    }
  } finally { await reader.cancel().catch(() => {}) }
}
