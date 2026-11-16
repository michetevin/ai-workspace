import { z } from 'zod'
import { brandingManifest } from '../branding/manifest.ts'

const title = z.string().trim().min(1).max(120)
export const setupInput = z.strictObject({
  name: title,
  type: title,
  language: z.string().trim().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).max(40),
  region: z.string().trim().regex(/^[A-Z]{2}$/),
  administrator: title,
  email: z.email().max(254),
  branding: brandingManifest,
})
export type Setup = z.infer<typeof setupInput>
export type Organization = Setup & { id: string }

export const statuses = ['Planned', 'In progress', 'Complete'] as const
export const projectInput = z.strictObject({
  title,
  objective: z.string().trim().max(4000),
  deadline: z.union([z.iso.date(), z.literal('')]),
  status: z.enum(statuses),
})
export const projectEdit = projectInput.extend({
  id: z.uuid(),
  version: z.int().positive(),
})
export type ProjectInput = z.infer<typeof projectInput>
export type Project = z.infer<typeof projectEdit>

export type AuditEntry = { id: number; action: string; subject: string; occurredAt: string }
export type Workspace = {
  version: string
  organization: Organization | null
  projects: Project[]
  recent: AuditEntry[]
}

export interface WorkspaceApi {
  snapshot(): Promise<Workspace>
  setup(input: Setup): Promise<Workspace>
  addProject(input: ProjectInput): Promise<Workspace>
  editProject(input: Project): Promise<Workspace>
}
