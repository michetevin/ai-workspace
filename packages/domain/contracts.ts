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
  parentId: z.uuid().optional(),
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

export const activityInput = z.strictObject({
  parentActivityId: z.uuid().optional(),
  projectId: z.uuid(), title, description: z.string().trim().max(6000),
  category: title, assignee: z.string().trim().max(120),
  status: z.enum(statuses), deadline: projectInput.shape.deadline,
  link: z.union([z.string().max(2048).url().refine(value => /^https?:\/\//i.test(value)), z.literal('')]),
  checklist: z.array(z.object({ title, complete: z.boolean() })).max(50),
})
export const activityEdit = activityInput.extend({ id: z.uuid(), version: z.int().positive() })
export type ActivityInput = z.infer<typeof activityInput>
export type ActivityEdit = z.infer<typeof activityEdit>
export const officeKind = z.enum(['spreadsheet', 'document', 'presentation'])
export type OfficeKind = z.infer<typeof officeKind>
export const activityFileName = z.string().min(5).max(170)
  .regex(/^[^<>:"/\\|?*\x00-\x1f]+\.(?:ods|odt|odp|xlsx|docx|pptx)$/i)
  .refine(value => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value))
export const activityFile = z.strictObject({ kind: officeKind, name: activityFileName })
export const activityFileTarget = z.strictObject({ projectId: z.uuid(), id: z.uuid() })
export const newFileActivity = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('create'), parentActivityId: z.uuid().optional(), projectId: z.uuid(), title, kind: officeKind, rows:z.array(z.array(z.string().max(1500)).max(40)).max(120).optional() }),
  z.strictObject({ mode: z.literal('import'), parentActivityId: z.uuid().optional(), projectId: z.uuid() }),
])
export const activityFileLimit = 20 * 1024 * 1024
export const activityFileWrite = activityFileTarget.extend({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  content: z.string().min(1).max(Math.ceil(activityFileLimit / 3) * 4),
})
export type NewFileActivity = z.infer<typeof newFileActivity>
export type ActivityFile = z.infer<typeof activityFile>
export type ActivityFileTarget = z.infer<typeof activityFileTarget>
export type ActivityFileWrite = z.infer<typeof activityFileWrite>
export type Activity = ActivityEdit & { file?: ActivityFile; comments: Array<{ id: string; text: string; author: string; at: string }> }
export const initialCategories = ['Communication', 'Accountability', 'Coordination']

export type AuditEntry = { id: number; action: string; subject: string; occurredAt: string }
export type Workspace = {
  diskNames?: Record<string,string>
  version: string
  organization: Organization | null
  projects: Project[]
  activities: Activity[]
  categories: string[]
  recentFileIds?: string[]
  recent: AuditEntry[]
}

export interface WorkspaceApi {
  snapshot(): Promise<Workspace>
  homeFiles(): Promise<Workspace>
  setBranding(input: Setup['branding']): Promise<Workspace>
  setup(input: Setup): Promise<Workspace>
  addProject(input: ProjectInput): Promise<Workspace>
  editProject(input: Project): Promise<Workspace>
  saveActivity(input: ActivityInput | ActivityEdit): Promise<Workspace>
  createFileActivity(input: NewFileActivity): Promise<{ id: string; data: Workspace } | null>
  readActivityFile(input: ActivityFileTarget): Promise<{ name: string; content: string; revision: string }>
  writeActivityFile(input: ActivityFileWrite): Promise<{ revision: string }>
  addComment(input: { id: string; text: string }): Promise<Workspace>
  openProjectFolder(id: string): Promise<void>
  saveCategories(input: string[]): Promise<Workspace>
}
