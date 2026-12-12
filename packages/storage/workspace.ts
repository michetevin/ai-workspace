import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { sharedActivityData, sharedReply } from '../sync/activities.ts'
import { brandingManifest } from '../branding/manifest.ts'
import {
  activityEdit, activityFile, activityInput, initialCategories, projectEdit, projectInput, setupInput,
  type Activity, type AuditEntry, type Organization, type Project, type Workspace,
} from '../domain/contracts.ts'

export class WorkspaceStore {
  readonly #db: DatabaseSync
  readonly #version: string

  constructor(file: string, version: string) {
    this.#version = version
    this.#db = new DatabaseSync(file)
    try {
      this.#db.exec('PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF;')
      const schema = this.#db.prepare('PRAGMA user_version').get()?.user_version
      if (schema !== 0 && schema !== 1 && schema !== 2 && schema !== 3 && schema !== 4) throw new Error('This workspace requires a newer application.')
      if (schema === 0) this.#transaction(() => this.#db.exec(`
        CREATE TABLE organization (
          slot INTEGER PRIMARY KEY CHECK (slot = 1), id TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL, type TEXT NOT NULL, language TEXT NOT NULL,
          region TEXT NOT NULL, administrator TEXT NOT NULL, email TEXT NOT NULL,
          branding TEXT NOT NULL CHECK (json_valid(branding))
        ) STRICT;
        CREATE TABLE project (
          id TEXT PRIMARY KEY, organizationId TEXT NOT NULL REFERENCES organization(id),
          title TEXT NOT NULL, objective TEXT NOT NULL, deadline TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('Planned', 'In progress', 'Complete')),
          version INTEGER NOT NULL CHECK (version >= 1)
        ) STRICT;
        CREATE TABLE audit (
          id INTEGER PRIMARY KEY, organizationId TEXT NOT NULL REFERENCES organization(id),
          action TEXT NOT NULL, subject TEXT NOT NULL, occurredAt TEXT NOT NULL
        ) STRICT;
        PRAGMA user_version = 1;
      `))
      if (schema < 2) this.#transaction(() => this.#db.exec(`
        CREATE TABLE activity (
          id TEXT PRIMARY KEY, organizationId TEXT NOT NULL REFERENCES organization(id),
          projectId TEXT NOT NULL REFERENCES project(id),
          data TEXT NOT NULL CHECK (json_valid(data)),
          version INTEGER NOT NULL CHECK (version >= 1)
        ) STRICT;
        CREATE INDEX activity_project ON activity(organizationId, projectId);
        CREATE TABLE activity_comment (
          id INTEGER PRIMARY KEY, activityId TEXT NOT NULL REFERENCES activity(id),
          author TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL
        ) STRICT;
        CREATE TABLE category (
          organizationId TEXT NOT NULL REFERENCES organization(id), label TEXT NOT NULL,
          PRIMARY KEY (organizationId, label)
        ) STRICT;
        PRAGMA user_version = 2;
      `))
      if (schema < 3) this.#transaction(() => this.#db.exec(`
        CREATE TABLE activity_file (
          activityId TEXT PRIMARY KEY REFERENCES activity(id),
          kind TEXT NOT NULL CHECK (kind IN ('spreadsheet', 'document', 'presentation')),
          name TEXT NOT NULL
        ) STRICT;
        PRAGMA user_version = 3;
      `))
      if (schema < 4) this.#transaction(() => this.#db.exec(`
        ALTER TABLE project ADD COLUMN parentId TEXT;
        CREATE TABLE opened_file (sequence INTEGER PRIMARY KEY, activityId TEXT NOT NULL UNIQUE REFERENCES activity_file(activityId));
        PRAGMA user_version = 4;
      `))
      this.#db.exec(`CREATE TABLE IF NOT EXISTS comment_link (local INTEGER PRIMARY KEY REFERENCES activity_comment(id), remote TEXT NOT NULL UNIQUE);
        CREATE TABLE IF NOT EXISTS sync_checkpoint (team TEXT NOT NULL, activity TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(team,activity));`)
      const missing = this.#db.prepare('SELECT id FROM activity_comment WHERE id NOT IN (SELECT local FROM comment_link)').all()
      this.#transaction(() => {for (const row of missing) this.#db.prepare('INSERT INTO comment_link VALUES(?,?)').run(row.id,randomUUID())})
      this.#db.exec('PRAGMA journal_mode = WAL;')
    } catch (error) {
      this.#db.close()
      throw error
    }
  }

  close() { this.#db.close() }

  snapshot(): Workspace {
    const organization = this.#organization()
    if (!organization) return { version: this.#version, organization, projects: [], activities: [], categories: initialCategories, recent: [] }
    const projects = this.#db.prepare(`
      SELECT id, title, objective, deadline, status, version, parentId FROM project
      WHERE organizationId = ? ORDER BY rowid DESC
    `).all(organization.id).map(row => projectEdit.parse({ ...row, parentId: row.parentId ?? undefined }))
    const recent = this.#db.prepare(`
      SELECT id, action, subject, occurredAt FROM audit
      WHERE organizationId = ? ORDER BY id DESC LIMIT 20
    `).all(organization.id) as AuditEntry[]
    const comments = this.#db.prepare('SELECT remote AS id,author,text,at FROM activity_comment JOIN comment_link ON local=activity_comment.id WHERE activityId=? ORDER BY local')
    const activities = this.#db.prepare(`
      SELECT a.id, a.projectId, a.data, a.version, f.kind, f.name
      FROM activity a LEFT JOIN activity_file f ON a.id = f.activityId
      WHERE a.organizationId = ? ORDER BY a.rowid DESC
    `).all(organization.id).map(row => ({
      ...activityEdit.parse({ ...JSON.parse(String(row.data)), id: row.id, projectId: row.projectId, version: row.version }),
      ...(row.name ? { file: activityFile.parse({ kind: row.kind, name: row.name }) } : {}),
      comments: comments.all(row.id) as Activity['comments'],
    }))
    const recentFileIds = this.#db.prepare('SELECT activityId FROM opened_file ORDER BY sequence DESC LIMIT 30').all().map(row => String(row.activityId))
    return { version: this.#version, organization, projects, activities, recentFileIds, categories: this.#categories(organization.id), recent }
  }

  ready() { return Boolean(this.#organization()) }

  backup(path: string) {
    this.#db.prepare('VACUUM INTO ?').run(path)
    const copy = new DatabaseSync(path, { readOnly: true })
    try {
      if (copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
        copy.prepare('PRAGMA user_version').get()?.user_version !== 4) throw new Error('Database backup failed validation.')
    } finally { copy.close() }
  }

  setup(input: unknown): Workspace {
    const data = setupInput.parse(input)
    this.#transaction(() => {
      if (this.#organization()) throw new Error('Organization setup is already complete.')
      const id = randomUUID()
      this.#db.prepare(`
        INSERT INTO organization (slot, id, name, type, language, region, administrator, email, branding)
        VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, data.name, data.type, data.language, data.region, data.administrator,
        data.email, JSON.stringify(data.branding))
      this.#audit(id, 'Organization created', data.name)
    })
    return this.snapshot()
  }

  setBranding(input: unknown) {
    const brand = brandingManifest.parse(input)
    const org = this.#requireOrganization()
    this.#db.prepare('UPDATE organization SET branding=? WHERE id=?').run(JSON.stringify(brand), org)
    return this.snapshot()
  }

  markOpened(id: string) {
    this.#db.prepare('INSERT OR REPLACE INTO opened_file(activityId) VALUES (?)').run(id)
  }

  ensureHomeFiles() {
    const id = this.#requireOrganization()
    this.#db.prepare(`INSERT OR IGNORE INTO project(id, organizationId, title, objective, deadline, status, version)
      VALUES (?, ?, 'My files', '', '', 'In progress', 1)`).run(id, id)
  }

  addProject(input: unknown): Workspace {
    const data = projectInput.parse(input)
    this.#transaction(() => {
      const organizationId = this.#requireOrganization()
      if (data.parentId) this.#requireProject(organizationId, data.parentId)
      this.#db.prepare(`
        INSERT INTO project (id, organizationId, title, objective, deadline, status, version, parentId)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      `).run(randomUUID(), organizationId, data.title, data.objective, data.deadline, data.status, data.parentId ?? null)
      this.#audit(organizationId, 'Project created', data.title)
    })
    return this.snapshot()
  }

  editProject(input: unknown): Workspace {
    const data: Project = projectEdit.parse(input)
    this.#transaction(() => {
      const organizationId = this.#requireOrganization()
      const result = this.#db.prepare(`
        UPDATE project SET title = ?, objective = ?, deadline = ?, status = ?, version = version + 1
        WHERE id = ? AND organizationId = ? AND version = ?
      `).run(data.title, data.objective, data.deadline, data.status, data.id, organizationId, data.version)
      if (result.changes !== 1) throw new Error('The project changed. Refresh before saving.')
      this.#audit(organizationId, 'Project updated', data.title)
    })
    return this.snapshot()
  }

  applySharedProject(id: string, input: unknown) {
    const projectId = z.uuid().parse(id)
    const data = projectInput.parse(input)
    this.#transaction(() => {
      const org = this.#requireOrganization()
      this.#db.prepare(`
        INSERT INTO project(id, organizationId, title, objective, deadline, status, version, parentId)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, objective=excluded.objective,
          deadline=excluded.deadline, status=excluded.status, parentId=excluded.parentId, version=project.version+1
        WHERE project.organizationId=excluded.organizationId
      `).run(projectId, org, data.title, data.objective, data.deadline, data.status, data.parentId ?? null)
      this.#audit(org, 'Shared project received', data.title)
    })
  }

  saveActivity(input: unknown) {
    const data = z.union([activityEdit, activityInput]).parse(input)
    this.#transaction(() => {
      const organizationId = this.#requireOrganization()
      this.#requireProject(organizationId, data.projectId)
      this.#validateFolder(data.projectId, data.parentActivityId, 'id' in data ? data.id : undefined)
      const { projectId, ...value } = data
      if ('id' in data) {
        const { id, version, ...activity } = data
        const changed = this.#db.prepare(`
          UPDATE activity SET data=?, version=version+1 WHERE id=? AND organizationId=? AND projectId=? AND version=?
        `).run(JSON.stringify(activity), id, organizationId, projectId, version)
        if (changed.changes !== 1) throw new Error('The activity changed. Refresh before saving.')
        this.#audit(organizationId, 'Activity updated', data.title)
      } else {
        if (!this.#categories(organizationId).includes(data.category)) throw new Error('Choose a configured category.')
        this.#insertActivity(randomUUID(), organizationId, projectId, value)
        this.#audit(organizationId, 'Activity created', data.title)
      }
    })
    return this.snapshot()
  }

  addFileActivity(id: string, projectId: string, title: string, file: unknown, parentActivityId?: string): Workspace {
    const { kind, name } = activityFile.parse(file)
    this.#transaction(() => {
      const organizationId = this.#requireOrganization()
      this.#requireProject(organizationId, projectId)
      this.#validateFolder(projectId, parentActivityId)
      const { projectId: _project, ...data } = activityInput.parse({
        projectId, parentActivityId, title, description: '', category: this.#categories(organizationId)[0], assignee: '',
        status: 'In progress', deadline: '', link: '', checklist: [],
      })
      this.#insertActivity(z.uuid().parse(id), organizationId, projectId, data)
      this.#db.prepare('INSERT INTO activity_file (activityId, kind, name) VALUES (?, ?, ?)').run(id, kind, name)
      this.#audit(organizationId, 'Activity created', data.title)
    })
    return this.snapshot()
  }

  #validateFolder(projectId: string, parent: string | undefined, id?: string) {
    const seen = new Set([id])
    const lookup = this.#db.prepare(`SELECT json_extract(a.data, '$.parentActivityId') AS parent FROM activity a
      LEFT JOIN activity_file f ON f.activityId=a.id WHERE a.id=? AND a.projectId=? AND f.activityId IS NULL`)
    while (parent) {
      if (seen.has(parent)) throw new Error('An activity cannot contain itself.')
      seen.add(parent)
      const row = lookup.get(parent, projectId)
      if (!row) throw new Error('The activity folder is unavailable.')
      parent = row.parent ? String(row.parent) : undefined
    }
  }

  #insertActivity(id: string, organizationId: string, projectId: string, data: unknown) {
    this.#db.prepare('INSERT INTO activity (id, organizationId, projectId, data, version) VALUES (?, ?, ?, ?, 1)')
      .run(id, organizationId, projectId, JSON.stringify(data))
  }

  #requireProject(organizationId: string, projectId: string) {
    if (!this.#db.prepare('SELECT id FROM project WHERE id = ? AND organizationId = ?').get(projectId, organizationId)) {
      throw new Error('The selected project is unavailable.')
    }
  }

  addComment(input: unknown) {
    const { id, text } = z.strictObject({ id: z.uuid(), text: z.string().trim().min(1).max(4000) }).parse(input)
    this.#transaction(() => {
      const org = this.#organization()
      if (!org) throw new Error('Complete organization setup first.')
      const activity = this.#db.prepare('SELECT data FROM activity WHERE id = ? AND organizationId = ?').get(id, org.id)
      if (!activity) throw new Error('This activity is no longer available.')
      const count = this.#db.prepare('SELECT count(*) AS count FROM activity_comment WHERE activityId = ?').get(id)
      if (Number(count?.count) >= 500) throw new Error('This activity has reached its comment limit.')
      const row = this.#db.prepare('INSERT INTO activity_comment (activityId, author, text, at) VALUES (?, ?, ?, ?)')
        .run(id, org.administrator, text, new Date().toISOString())
      this.#db.prepare('INSERT INTO comment_link VALUES(?,?)').run(row.lastInsertRowid, randomUUID())
      this.#audit(org.id, 'Activity comment added', JSON.parse(String(activity.data)).title)
    })
    return this.snapshot()
  }

  saveCategories(input: unknown) {
    const labels = z.array(z.string().trim().min(1).max(120)).min(1).max(20).parse(input)
    if (new Set(labels.map(label => label.toLocaleLowerCase())).size !== labels.length) throw new Error('Categories must be unique.')
    this.#transaction(() => {
      const org = this.#requireOrganization()
      this.#db.prepare('DELETE FROM category WHERE organizationId = ?').run(org)
      const insert = this.#db.prepare('INSERT INTO category (organizationId, label) VALUES (?, ?)')
      for (const label of labels) insert.run(org, label)
      this.#audit(org, 'Activity categories updated', labels.join(', '))
    })
    return this.snapshot()
  }

  checkpoint(team: string, id: string) {
    const row = this.#db.prepare('SELECT data FROM sync_checkpoint WHERE team=? AND activity=?').get(team,id)
    return row ? JSON.parse(String(row.data)) as {local:number;remote:number;hash:string;fileRevision:number} : {local:0,remote:0,hash:'',fileRevision:0}
  }

  saveCheckpoint(team:string,id:string,data:ReturnType<WorkspaceStore['checkpoint']>) {
    this.#db.prepare('INSERT INTO sync_checkpoint VALUES(?,?,?) ON CONFLICT(team,activity) DO UPDATE SET data=excluded.data').run(team,id,JSON.stringify(data))
  }

  receiveActivity(id:string, input:unknown, expected:number) {
    const {file,projectId,...data}=sharedActivityData.parse(input)
    const org=this.#requireOrganization()
    this.#requireProject(org,projectId)
    this.#transaction(()=>{
      const current=this.#db.prepare('SELECT version,projectId FROM activity WHERE id=?').get(z.uuid().parse(id))
      if((current?.version ?? 0)!==expected || (current && current.projectId!==projectId)) throw Error('Activity changed locally during sync.')
      if(current) this.#db.prepare('UPDATE activity SET data=?, version=version+1 WHERE id=?').run(JSON.stringify(data),id)
      else this.#insertActivity(id,org,projectId,data)
      if(file) this.#db.prepare('INSERT INTO activity_file VALUES(?,?,?) ON CONFLICT(activityId) DO NOTHING').run(id,file.kind,file.name)
    })
    return expected+1
  }

  receiveReply(id:string, input:unknown) {
    const reply=sharedReply.parse(input)
    this.#transaction(()=>{
      if(this.#db.prepare('SELECT local FROM comment_link WHERE remote=?').get(reply.id)) return
      const row=this.#db.prepare('INSERT INTO activity_comment(activityId,author,text,at) VALUES(?,?,?,?)').run(id,reply.author,reply.text,reply.at)
      this.#db.prepare('INSERT INTO comment_link VALUES(?,?)').run(row.lastInsertRowid,reply.id)
    })
  }

  #categories(organizationId: string) {
    const saved = this.#db.prepare('SELECT label FROM category WHERE organizationId = ? ORDER BY rowid').all(organizationId)
    return saved.length ? saved.map(row => String(row.label)) : initialCategories
  }

  #organization(): Organization | null {
    const row = this.#db.prepare(`
      SELECT id, name, type, language, region, administrator, email, branding
      FROM organization WHERE slot = 1
    `).get()
    if (!row) return null
    const { id, branding, ...data } = row
    return { id: String(id), ...setupInput.parse({
      ...data, branding: brandingManifest.parse(JSON.parse(String(branding))),
    }) }
  }

  #requireOrganization(): string {
    const org = this.#organization()
    if (!org) throw new Error('Complete organization setup before creating a project.')
    return org.id
  }

  #audit(organizationId: string, action: string, subject: string) {
    this.#db.prepare('INSERT INTO audit (organizationId, action, subject, occurredAt) VALUES (?, ?, ?, ?)')
      .run(organizationId, action, subject, new Date().toISOString())
  }

  #transaction<T>(operation: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      this.#db.exec('COMMIT')
      return result
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
  }
}
