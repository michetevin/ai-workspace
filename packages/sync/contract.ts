import { z } from 'zod'
import { projectInput, type ProjectInput } from '../domain/contracts.ts'

export const sharedProject = z.strictObject({ id: z.uuid(), revision: z.int().positive(), data: projectInput })
export const writeProject = z.strictObject({ baseRevision: z.int().min(0), data: projectInput })
export const syncConfig = z.strictObject({
  endpoint: z.string().trim().max(500).url(),
  team: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  token: z.union([z.literal(''), z.string().regex(/^[a-zA-Z0-9_-]{40,128}$/)]),
  automatic: z.boolean(),
})

export type SharedProject = z.infer<typeof sharedProject>
export const fileLimit = 20 * 1024 * 1024
export const documentName = z.string().min(1).max(240).regex(/^[^/\\:*?"<>|\x00-\x1f]+\.(?:odt|ods|odp|docx|xlsx|pptx|doc|xls|ppt|rtf|txt|csv)$/i)
export const contentHash = z.string().regex(/^[a-f0-9]{64}$/)
export const sharedDocument = z.strictObject({
  hash: contentHash, name: documentName, size: z.int().min(1).max(fileLimit),
  addedAt: z.iso.datetime(),
})
export type SharedDocument = z.infer<typeof sharedDocument>
export const documentVersion = z.strictObject({
  revision: z.int().positive(), size: z.int().min(1).max(fileLimit), savedAt: z.iso.datetime(), savedBy: z.string(),
})
export const projectDocument = documentVersion.extend({ id: z.uuid(), name: documentName })
export const officeSession = z.strictObject({
  action: z.url({ protocol: /^https$/ }), token: z.string().regex(/^[a-f0-9]{64}$/), expires: z.int().positive(),
})
export type DocumentVersion = z.infer<typeof documentVersion>
export type ProjectDocument = z.infer<typeof projectDocument>
export type OfficeSession = z.infer<typeof officeSession>
export type SyncInput = z.infer<typeof syncConfig>
export type ProjectConflict = { local: ProjectInput; remote: SharedProject }
export type SyncStatus = {
  endpoint: string; team: string; automatic: boolean; hasToken: boolean;
  lastSync: string | null; pending: number; conflicts: ProjectConflict[]; error: string;
}

const equivalent = (a: ProjectInput, b: ProjectInput) =>
  a.parentId === b.parentId && a.title === b.title && a.objective === b.objective && a.deadline === b.deadline && a.status === b.status

export function nextSyncAction(local: ProjectInput | undefined, remote: SharedProject | undefined, baseline: SharedProject | undefined) {
  if (!local) return remote ? 'receive' : 'none'
  if (!remote) return baseline ? 'missing' : 'send'
  if (equivalent(local, remote.data)) return 'agree'
  if (!baseline) return 'conflict'
  if (equivalent(local, baseline.data)) return 'receive'
  if (remote.revision === baseline.revision && equivalent(remote.data, baseline.data)) return 'send'
  return 'conflict'
}
