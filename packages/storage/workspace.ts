import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { brandingManifest } from '../branding/manifest.ts'
import {
  projectEdit, projectInput, setupInput,
  type AuditEntry, type Organization, type Project, type Workspace,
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
      if (schema !== 0 && schema !== 1) throw new Error('This workspace requires a newer application.')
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
      this.#db.exec('PRAGMA journal_mode = WAL;')
    } catch (error) {
      this.#db.close()
      throw error
    }
  }

  close() { this.#db.close() }

  snapshot(): Workspace {
    const organization = this.#organization()
    if (!organization) return { version: this.#version, organization, projects: [], recent: [] }
    const projects = this.#db.prepare(`
      SELECT id, title, objective, deadline, status, version FROM project
      WHERE organizationId = ? ORDER BY rowid DESC
    `).all(organization.id).map(row => projectEdit.parse(row))
    const recent = this.#db.prepare(`
      SELECT id, action, subject, occurredAt FROM audit
      WHERE organizationId = ? ORDER BY id DESC LIMIT 20
    `).all(organization.id) as AuditEntry[]
    return { version: this.#version, organization, projects, recent }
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

  addProject(input: unknown): Workspace {
    const data = projectInput.parse(input)
    this.#transaction(() => {
      const organizationId = this.#requireOrganization()
      this.#db.prepare(`
        INSERT INTO project (id, organizationId, title, objective, deadline, status, version)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `).run(randomUUID(), organizationId, data.title, data.objective, data.deadline, data.status)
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
