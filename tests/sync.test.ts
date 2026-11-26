import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import test from 'node:test'
import worker, { type Environment, type Statement } from '../services/api/worker.ts'
import { nextSyncAction } from '../packages/sync/contract.ts'

const planned = { title: 'Shared work', objective: 'Plan this week', status: 'Planned', deadline: '' } as const
test('team sync preserves concurrent local and remote edits', () => {
  const baseline = { id: randomUUID(), revision: 1, data: planned }
  const local = { ...planned, title: 'Local edit' }
  const remote = { ...baseline, revision: 2, data: { ...planned, title: 'Remote edit' } }
  assert.equal(nextSyncAction(local, remote, baseline), 'conflict')
  assert.equal(nextSyncAction(planned, remote, baseline), 'receive')
  assert.equal(nextSyncAction(local, baseline, baseline), 'send')
  assert.equal(nextSyncAction(remote.data, remote, baseline), 'agree')
  assert.equal(nextSyncAction(local, undefined, baseline), 'missing')
})

function adapter(stmt: StatementSync, params: Array<string | number> = []): Statement {
  return {
    bind: (...args) => adapter(stmt, args),
    first: async <T>() => (stmt.get(...params) ?? null) as T | null,
    all: async <T>() => ({ results: stmt.all(...params) as T[] }),
  }
}

test('worker authenticates the team and rejects stale writes', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(readFileSync(new URL('../services/api/schema.sql', import.meta.url), 'utf8'))
    const token = 'a'.repeat(44)
    const read = 'b'.repeat(44)
    const hash = (value: string) => createHash('sha256').update(value).digest('hex')
    const member = db.prepare('INSERT INTO member(team,token_hash,role) VALUES (?,?,?)')
    member.run('test-team', hash(token), 'write')
    member.run('test-team', hash(read), 'read')
    const env: Environment = { DB: { prepare: sql => adapter(db.prepare(sql)) } }
    const id = randomUUID()
    const request = (method: 'GET' | 'PUT', key: string, team: string, revision?: number) =>
      worker.fetch(new Request('https://sync.test/v1/' + team + '/projects' + (method === 'PUT' ? '/' + id : ''), {
        method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: method === 'PUT' ? JSON.stringify({ baseRevision: revision, data: {
          ...planned, title: revision === 0 ? 'Initial' : revision === 1 ? 'Updated' : 'New',
        } }) : undefined,
      }), env)
    assert.equal((await request('GET', token, 'somewhere-else')).status, 401)
    assert.equal((await request('PUT', read, 'test-team', 0)).status, 403)
    assert.equal((await request('PUT', token, 'test-team', 0)).status, 200)
    assert.equal((await request('PUT', token, 'test-team', 1)).status, 200)
    assert.equal((await request('PUT', token, 'test-team', 0)).status, 409)
    const items = await (await request('GET', read, 'test-team')).json()
    assert.deepEqual(items, [{ id, revision: 2, data: { ...planned, title: 'Updated' } }])
  } finally { db.close() }
})

test('worker verifies and isolates immutable shared documents', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(readFileSync(new URL('../services/api/schema.sql', import.meta.url), 'utf8'))
    const token = 'c'.repeat(44)
    const hash = (value: string) => createHash('sha256').update(value).digest('hex')
    const insert = db.prepare('INSERT INTO member(team,token_hash,role) VALUES (?,?,?)')
    insert.run('team-alpha', hash(token), 'write')
    insert.run('team-beta', hash(token), 'write')
    const objects = new Map<string, Uint8Array>()
    const env: Environment = {
      DB: { prepare: sql => adapter(db.prepare(sql)) },
      FILES: {
        get: async key => {
          const bytes = objects.get(key)
          return bytes ? { body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close() } }) } : null
        },
        put: async (key, value) => { if (!objects.has(key)) objects.set(key, value) },
      },
    }
    const contents = 'synthetic document'
    const digest = hash(contents)
    const call = (team: string, method: 'GET' | 'PUT', body?: string) =>
      worker.fetch(new Request('https://sync.test/v1/' + team + '/files/' + digest, {
        method, headers: { authorization: 'Bearer ' + token, 'x-document-name': 'sample.txt' }, body,
      }), env)
    assert.equal((await call('team-alpha', 'PUT', 'wrong bytes')).status, 400)
    assert.equal((await call('team-alpha', 'PUT', contents)).status, 200)
    assert.equal((await call('team-beta', 'GET')).status, 404)
    assert.equal(await (await call('team-alpha', 'GET')).text(), contents)
    assert.equal(objects.size, 1)
  } finally { db.close() }
})

test('collaborative documents retain versions and recheck session membership', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(readFileSync(new URL('../services/api/schema.sql', import.meta.url), 'utf8'))
    const writer = 'd'.repeat(44)
    const viewer = 'e'.repeat(44)
    const hash = (value: string) => createHash('sha256').update(value).digest('hex')
    const addMember = db.prepare('INSERT INTO member VALUES (?,?,?)')
    addMember.run('test-team', hash(writer), 'write')
    addMember.run('test-team', hash(viewer), 'read')
    const project = randomUUID()
    db.prepare('INSERT INTO shared_project VALUES (?,?,?,?)').run('test-team', project, 1, JSON.stringify(planned))
    const data = new Map<string, Uint8Array>()
    const env: Environment = {
      COLLABORA_EDITOR_URL: 'https://office.test/browser/current/cool.html',
      DB: { prepare: sql => adapter(db.prepare(sql)) },
      FILES: {
        put: async (key, bytes) => { if (!data.has(key)) data.set(key, bytes) },
        get: async key => {
          const bytes = data.get(key)
          return bytes ? { body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close() } }) } : null
        },
      },
    }
    const base = 'https://sync.test/v1/test-team/collaboration/' + project
    const file = (value: number) => new Uint8Array([0x50, 0x4b, 3, 4, value])
    const call = (url: string, member: string, method = 'GET', body?: Uint8Array<ArrayBuffer>) =>
      worker.fetch(new Request(url, {
        method, body, headers: { authorization: 'Bearer ' + member, 'x-document-name': 'plan.ods' },
      }), env)
    assert.equal((await call(base, viewer, 'POST', file(1))).status, 403)
    const created = await call(base, writer, 'POST', file(1))
    assert.equal(created.status, 201)
    const { id } = await created.json() as { id: string }
    const session = async (member: string) => {
      const reply = await call(base + '/' + id + '/session', member, 'POST')
      assert.equal(reply.status, 200)
      return (await reply.json() as { token: string }).token
    }
    const first = await session(writer)
    const second = await session(writer)
    const readOnly = await session(viewer)
    const office = (token: string, contents: boolean, body?: Uint8Array<ArrayBuffer>) =>
      worker.fetch(new Request('https://sync.test/wopi/files/' + id + (contents ? '/contents' : '') +
        '?access_token=' + token, { method: body ? 'POST' : 'GET', body, headers: { 'x-wopi-override': 'PUT' } }), env)

    assert.equal((await office('bad-token', false)).status, 401)
    const fileInfo = await (await office(readOnly, false)).json() as { UserCanWrite: boolean }
    assert.equal(fileInfo.UserCanWrite, false)
    assert.equal((await office(readOnly, true, file(2))).status, 403)
    assert.equal((await office(first, true, file(2))).status, 200)
    assert.equal((await office(second, true, file(3))).status, 409)
    const saved = new Uint8Array(await (await office(first, true)).arrayBuffer())
    assert.deepEqual(saved, file(2))
    const versions = await (await call(base + '/' + id + '/versions', viewer)).json() as Array<{ revision: number }>
    assert.deepEqual(versions.map(item => item.revision), [2, 1])
    db.prepare('DELETE FROM member WHERE token_hash=?').run(hash(viewer))
    assert.equal((await office(readOnly, true)).status, 401)
  } finally { db.close() }
})
