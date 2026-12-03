import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { neutralBrand } from '../packages/branding/manifest.ts'
import { WorkspaceStore } from '../packages/storage/workspace.ts'
import { ProjectFolders } from '../packages/storage/project-folder.ts'

const organization = {
  name: 'Community Lab', type: 'Nonprofit', language: 'en', region: 'ZA',
  administrator: 'Local Administrator', email: 'admin@example.test', branding: neutralBrand,
}
const project = { title: 'Planning', objective: 'Set the schedule', deadline: '2027-01-15', status: 'Planned' }

test('setup, project edits and audit entries persist across launches', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-workspace-test-'))
  const file = join(directory, 'workspace.sqlite')
  let store = new WorkspaceStore(file, '0.1.0')
  try {
    assert.equal(store.snapshot().organization, null)
    assert.throws(() => store.addProject(project), /setup/i)
    assert.equal(store.setup(organization).organization?.name, 'Community Lab')
    assert.throws(() => store.setup(organization), /already/i)
    const [original] = store.addProject(project).projects
    const updated = store.editProject({ ...original, status: 'Complete' })
    assert.equal(updated.projects[0].version, 2)
    assert.throws(() => store.editProject({ ...original, title: 'Stale edit' }), /changed/)
    store.close()
    store = new WorkspaceStore(file, '0.1.0')
    assert.equal(store.snapshot().projects[0].status, 'Complete')
    assert.deepEqual(store.snapshot().recent.map(entry => entry.action),
      ['Project updated', 'Project created', 'Organization created'])
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('invalid organization and project data are rejected before a write', () => {
  const store = new WorkspaceStore(':memory:', '0.1.0')
  try {
    assert.throws(() => store.setup({ ...organization, branding: { ...neutralBrand, primary: 'red' } }))
    assert.equal(store.snapshot().organization, null)
    store.setup(organization)
    assert.throws(() => store.addProject({ ...project, deadline: '2027-02-31' }))
    assert.equal(store.snapshot().projects.length, 0)
    assert.equal(store.snapshot().recent.length, 1)
  } finally { store.close() }
})

test('opening a newer schema fails without rewriting it', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-workspace-schema-'))
  const file = join(directory, 'workspace.sqlite')
  try {
    const original = new DatabaseSync(file)
    original.exec('PRAGMA user_version = 999')
    original.close()
    assert.throws(() => new WorkspaceStore(file, '0.1.0'), /newer/)
    const verified = new DatabaseSync(file, { readOnly: true })
    try { assert.equal(verified.prepare('PRAGMA user_version').get()?.user_version, 999) }
    finally { verified.close() }
  } finally { rmSync(directory, { recursive: true, force: true }) }
})

test('activities, category settings and comments survive a verified backup and reopen', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-workspace-recovery-'))
  const file = join(directory, 'workspace.sqlite')
  const backup = join(directory, 'recovery.sqlite')
  const source = new WorkspaceStore(file, '0.2.0')
  try {
    source.setup(organization)
    const [parent] = source.addProject(project).projects
    source.saveCategories(['Delivery'])
    const [activity] = source.saveActivity({
      projectId: parent.id, title: 'Draft agenda', description: '', status: 'Planned',
      assignee: '', category: 'Delivery', deadline: '', link: '', checklist: [{ title: 'Prepare', complete: false }],
    }).activities
    source.addComment({ id: activity.id, text: 'First draft due this week.' })
    source.backup(backup)
    const restored = new WorkspaceStore(backup, '0.2.0')
    try {
      assert.deepEqual(restored.snapshot(), source.snapshot())
    } finally { restored.close() }
  } finally { source.close(); rmSync(directory, { recursive: true, force: true }) }
})

test('existing activities survive migration and file activity saves reject stale tabs', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-workspace-activity-file-'))
  const path = join(directory, 'workspace.sqlite')
  const original = new WorkspaceStore(path, '0.2.0')
  original.setup(organization)
  const [parent] = original.addProject(project).projects
  original.saveActivity({
    projectId: parent.id, title: 'Old task', description: '', status: 'Planned',
    assignee: '', category: 'Communication', deadline: '', link: '', checklist: [],
  })
  original.close()
  const previousVersion = new DatabaseSync(path)
  previousVersion.exec('DROP TABLE opened_file; ALTER TABLE project DROP COLUMN parentId; DROP TABLE activity_file; PRAGMA user_version = 2;')
  previousVersion.close()

  const migrated = new WorkspaceStore(path, '0.3.0')
  try {
    assert.equal(migrated.snapshot().activities[0].title, 'Old task')
    const target = { projectId: parent.id, id: randomUUID() }
    const file = { kind: 'spreadsheet', name: 'Plan.ods' } as const
    const folders = new ProjectFolders(join(directory, 'projects'))
    const originalBytes = Buffer.from([80, 75, 3, 4, 1])
    const changedBytes = Buffer.from([80, 75, 3, 4, 2])
    await folders.createActivityFile(migrated.snapshot(), target, file, originalBytes)
    const snapshot = migrated.addFileActivity(target.id, parent.id, 'Plan', file)
    assert.deepEqual(snapshot.activities[0].file, file)
    const originalFile = await folders.readActivityFile(snapshot, target)
    await folders.writeActivityFile(snapshot, target, originalFile.revision, changedBytes)
    await assert.rejects(folders.writeActivityFile(snapshot, target, originalFile.revision, originalBytes), /changed since/)
    assert.equal((await folders.readActivityFile(snapshot, target)).content, changedBytes.toString('base64'))
    await assert.rejects(folders.readActivityFile(snapshot, { ...target, projectId: randomUUID() }), /unavailable/)
    const backup = join(directory, 'backup.sqlite')
    migrated.backup(backup)
    const reopened = new WorkspaceStore(backup, '0.3.0')
    try { assert.deepEqual(reopened.snapshot().activities[0].file, file) }
    finally { reopened.close() }
  } finally { migrated.close(); rmSync(directory, { recursive: true, force: true }) }
})

test('nested folders preserve file identity, reject cycles, and keep a single Home location', () => {
  const store = new WorkspaceStore(':memory:', '0.4.0')
  try {
    const org = store.setup(organization).organization!
    store.ensureHomeFiles()
    store.ensureHomeFiles()
    assert.deepEqual(store.snapshot().projects.map(p => p.id), [org.id])
    const [root] = store.addProject(project).projects
    const [child] = store.addProject({ ...project, title: 'Quarter', parentId: root.id }).projects
    assert.equal(child.parentId, root.id)
    const task = { projectId: child.id, title: 'Review', description: '', status: 'Planned',
      assignee: '', category: 'Communication', deadline: '', link: '', checklist: [] }
    const [folder] = store.saveActivity(task).activities
    const [nested] = store.saveActivity({ ...task, title: 'Notes', parentActivityId: folder.id }).activities
    const file = { kind: 'document', name: 'Agenda.odt' }
    const id = randomUUID()
    store.addFileActivity(id, child.id, 'Agenda', file, nested.id)
    assert.throws(() => store.addFileActivity(randomUUID(), root.id, 'Other', file, nested.id), /unavailable/)
    assert.throws(() => store.saveActivity({ ...task, id: folder.id, version: folder.version, parentActivityId: nested.id }), /itself/)
    store.markOpened(id)
    const second = randomUUID()
    store.addFileActivity(second, org.id, 'Brief', file)
    store.markOpened(second)
    store.markOpened(id)
    assert.deepEqual(store.snapshot().recentFileIds, [id, second])
  } finally { store.close() }
})
