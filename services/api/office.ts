import { documentName } from '../../packages/sync/contract.ts'
import { readFile, type Environment } from './worker.ts'

type Member = { role: 'read' | 'write'; hash: string }
type FileRow = { id: string; team: string; name: string; revision: number; hash: string; size: number; saved_at: string; saved_by: string }
type DocumentRoute = { team: string; project: string; id?: string; action?: string; member: Member }
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
const json = (data: unknown, status = 200) => Response.json(data, { status, headers })
const failure = (error: string, status: number) => json({ error }, status)
const actor = (hash: string) => 'Member ' + hash.slice(0, 12)
const metadata = (file: FileRow) => ({
  id: file.id, name: file.name, size: file.size, revision: file.revision, savedAt: file.saved_at, savedBy: file.saved_by,
})
const key = (team: string, hash: string) => team + '/editor/' + hash
const officeArchive = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04

export async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function editorUrl(env: Environment) {
  if (!env.COLLABORA_EDITOR_URL) return null
  try {
    const url = new URL(env.COLLABORA_EDITOR_URL)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !/^\/browser\/[^/]+\/cool\.html$/.test(url.pathname)) return null
    return url
  } catch { return null }
}

export function editorAvailable(env: Environment) {
  return Boolean(env.FILES && editorUrl(env))
}

export async function collaboration(request: Request, env: Environment, route: DocumentRoute) {
  const { team, project, id, action, member } = route
  const projectExists = await env.DB.prepare('SELECT 1 FROM shared_project WHERE team=? AND id=?').bind(team, project).first()
  if (!projectExists) return failure('Sync this project before adding a collaborative document.', 404)
  if (!id && request.method === 'GET') {
    const records = await env.DB.prepare('SELECT * FROM project_document WHERE team=? AND project=? ORDER BY name, id LIMIT 200')
      .bind(team, project).all<FileRow>()
    return json(records.results.map(metadata))
  }
  if (!id && request.method === 'POST') {
    if (member.role !== 'write') return failure('This member has read access.', 403)
    let name: string
    try { name = documentName.parse(decodeURIComponent(request.headers.get('x-document-name') ?? '')) }
    catch { return failure('Choose a supported office document.', 400) }
    if (!/\.(?:ods|xlsx|odt|docx|odp|pptx)$/i.test(name)) return failure('Choose an editable office document.', 415)
    const body = await readFile(request)
    if (!body) return failure('Choose a document under 20 MB.', 413)
    if (!officeArchive(body)) {
      return failure('The selected file is not an OpenDocument or Office ZIP file.', 415)
    }
    const hash = await sha256(body)
    await env.FILES!.put(key(team, hash), body, { onlyIf: { etagDoesNotMatch: '*' } })
    const file = await env.DB.prepare(`
      INSERT INTO project_document(id,team,project,name,revision,hash,size,saved_at,saved_by)
      SELECT ?,?,?,?,1,?,?,?,? WHERE
      (SELECT count(*) FROM project_document WHERE team=? AND project=?) < 200
      RETURNING *
    `).bind(crypto.randomUUID(), team, project, name, hash, body.byteLength, new Date().toISOString(),
      actor(member.hash), team, project).first<FileRow>()
    return file ? json(metadata(file), 201) : failure('The project has reached its document limit.', 409)
  }
  if (!id) return failure('Unsupported document operation.', 405)
  const file = await env.DB.prepare('SELECT * FROM project_document WHERE team=? AND project=? AND id=?')
    .bind(team, project, id).first<FileRow>()
  if (!file) return failure('Document unavailable.', 404)
  if (request.method === 'GET' && action === 'versions') {
    const rows = await env.DB.prepare(`
      SELECT revision,size,saved_at AS savedAt,saved_by AS savedBy FROM project_document_version
      WHERE document=? ORDER BY revision DESC LIMIT 100
    `).bind(id).all()
    return json(rows.results)
  }
  if (request.method !== 'POST' || action !== 'session') return failure('Unsupported document operation.', 405)
  const origin = new URL(request.url).origin
  if (!origin.startsWith('https://')) return failure('The editor requires an HTTPS workspace endpoint.', 400)
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const token = Array.from(raw, part => part.toString(16).padStart(2, '0')).join('')
  const expires = Date.now() + 4 * 60 * 60_000
  await env.DB.prepare('DELETE FROM office_session WHERE expires<=? RETURNING token_hash').bind(Date.now()).first()
  await env.DB.prepare('INSERT INTO office_session VALUES (?,?,?,?,?) RETURNING token_hash')
    .bind(await sha256(new TextEncoder().encode(token)), id, member.hash, expires, file.revision).first()
  const editor = editorUrl(env)!
  editor.searchParams.set('WOPISrc', origin + '/wopi/files/' + id)
  return json({ action: editor.href, token, expires })
}

export async function officeRequest(request: Request, env: Environment, id: string, contents: boolean) {
  const token = new URL(request.url).searchParams.get('access_token')
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return failure('Unauthorized.', 401)
  const hash = await sha256(new TextEncoder().encode(token))
  const file = await env.DB.prepare(`
    SELECT p.*, m.role, s.member_hash, s.base_revision FROM project_document p
    JOIN office_session s ON s.document=p.id
    JOIN member m ON m.team=p.team AND m.token_hash=s.member_hash
    WHERE p.id=? AND s.token_hash=? AND s.expires>?
  `).bind(id, hash, Date.now()).first<FileRow & { role: Member['role']; member_hash: string; base_revision: number }>()
  if (!file) return failure('Unauthorized.', 401)
  if (request.method === 'GET' && !contents) {
    return json({
      BaseFileName: file.name, Size: file.size, Version: String(file.revision), LastModifiedTime: file.saved_at,
      OwnerId: file.team, UserId: file.member_hash.slice(0, 24), UserFriendlyName: actor(file.member_hash),
      UserCanWrite: file.role === 'write', SupportsUpdate: true, SupportsLocks: false, UserCanRename: false,
    })
  }
  if (request.method === 'GET' && contents) {
    const object = await env.FILES!.get(key(file.team, file.hash))
    if (!object) return failure('Stored document is unavailable.', 503)
    await updateSessionVersion(env, hash, file.revision)
    return new Response(object.body, { headers: { ...headers, 'content-type': 'application/octet-stream' } })
  }
  if (!contents || request.method !== 'POST' || request.headers.get('x-wopi-override') !== 'PUT') {
    return failure('Unsupported document operation.', 405)
  }
  if (file.role !== 'write') return failure('This member has read access.', 403)
  const lastModified = request.headers.get('x-lool-wopi-timestamp') ?? request.headers.get('x-cool-wopi-timestamp')
  if (lastModified ? Date.parse(lastModified) !== Date.parse(file.saved_at) : file.base_revision !== file.revision) {
    return failure('The document changed. Reopen it before saving again.', 409)
  }
  const body = await readFile(request)
  if (!body) return failure('The document exceeds 20 MB.', 413)
  if (!officeArchive(body)) return failure('The editor must return a valid office file.', 415)
  const current = await sha256(body)
  if (current === file.hash) return json({ LastModifiedTime: file.saved_at })
  await env.FILES!.put(key(file.team, current), body, { onlyIf: { etagDoesNotMatch: '*' } })
  const version = await env.DB.prepare(`
    UPDATE project_document SET revision=revision+1, hash=?, size=?, saved_at=?, saved_by=?
    WHERE id=? AND revision=? AND EXISTS (
      SELECT 1 FROM member WHERE team=? AND token_hash=? AND role='write'
    )
    RETURNING saved_at, revision
  `).bind(current, body.byteLength, new Date().toISOString(), actor(file.member_hash), file.id, file.revision, file.team, file.member_hash)
    .first<{ saved_at: string; revision: number }>()
  if (!version) return failure('The document changed or you no longer have edit access.', 409)
  await updateSessionVersion(env, hash, version.revision)
  return json({ LastModifiedTime: version.saved_at })
}

function updateSessionVersion(env: Environment, tokenHash: string, revision: number) {
  return env.DB.prepare('UPDATE office_session SET base_revision=MAX(base_revision,?) WHERE token_hash=? RETURNING token_hash')
    .bind(revision, tokenHash).first()
}
