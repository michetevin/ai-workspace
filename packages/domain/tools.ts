import type { Enrollment,TeamTask } from '../sync/team.ts'
import { z } from 'zod'
import type { DocumentVersion, OfficeSession, ProjectDocument, SharedDocument, SyncInput, SyncStatus } from '../sync/contract.ts'
import type { UpdateStatus } from '../updates/updates.ts'

export const providers = ['OpenAI', 'Anthropic', 'Gemini', 'DeepSeek', 'Compatible', 'Ollama'] as const
export const providerInput = z.strictObject({
  provider: z.enum(providers),
  endpoint: z.string().trim().max(500),
  model: z.string().trim().min(1).max(120).regex(/^[a-z0-9][a-z0-9:._\/-]*$/i),
  key: z.string().trim().max(4096),
  dailyRequests: z.int().min(1).max(500),
  outputTokens: z.int().min(32).max(4096),
})
export type ProviderInput = z.infer<typeof providerInput>

export const imageOptions = z.strictObject({
  format: z.enum(['jpeg', 'png', 'webp']),
  width: z.int().min(1).max(8192),
  height: z.int().min(1).max(8192),
  fit: z.enum(['contain', 'crop']),
  quality: z.int().min(1).max(100),
  contrast: z.number().min(0.5).max(2),
  sharpness: z.number().min(0).max(3),
})
export type ImageOptions = z.infer<typeof imageOptions>

const rect = z.strictObject({
  x: z.int().min(0).max(8192), y: z.int().min(0).max(8192),
  width: z.int().min(0).max(8192), height: z.int().min(0).max(8192),
})
export const browserCommand = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('state') }),
  z.strictObject({ operation: z.literal('add') }),
  z.strictObject({ operation: z.literal('show'), bounds: rect.nullable() }),
  z.strictObject({ operation: z.literal('navigate'), url: z.string().trim().min(1).max(4096) }),
  z.strictObject({ operation: z.literal('select'), tabId: z.uuid() }),
  z.strictObject({ operation: z.literal('close'), tabId: z.uuid() }),
  z.strictObject({ operation: z.literal('action'), action: z.enum(['back', 'forward', 'reload', 'bookmark']) }),
])
export type BrowserCommand = z.infer<typeof browserCommand>
export type SiteEntry = { url: string; title: string }
export type BrowserState = {
  tabs: Array<SiteEntry & { id: string; loading: boolean; error: string }>
  active: string | null
  history: SiteEntry[]
  bookmarks: SiteEntry[]
  downloads: Array<{ name: string; state: string }>
  back: boolean
  forward: boolean
}

export type OfficeStatus = { id: string; name: string; size: number; versions: number }
export type FileResult = { name: string; success: boolean; reason?: string }
export type ProviderStatus = Omit<ProviderInput, 'key'> & { hasKey: boolean; usedToday: number }

export interface ToolApi {
  browser(input: BrowserCommand): Promise<BrowserState>
  browserChanged(callback: (value: BrowserState) => void): () => void
  runtimes(): Promise<{ office: boolean; image: boolean; ffmpeg: boolean }>
  importOffice(): Promise<OfficeStatus | null>
  officeFiles(): Promise<OfficeStatus[]>
  openOffice(name: string): Promise<void>
  createProjectOffice(input: { projectId: string; title: string; kind: 'document' | 'spreadsheet' | 'presentation'; publish: boolean }):
    Promise<{ name: string; published: ProjectDocument | null; error?: string }>
  projectDocuments(projectId: string): Promise<ProjectDocument[]>
  publishDocument(projectId: string, id: string): Promise<ProjectDocument>
  documentVersions(projectId: string, id: string): Promise<DocumentVersion[]>
  documentSession(projectId: string, id: string): Promise<OfficeSession>
  officeVersion(name: string): Promise<OfficeStatus[]>
  exportPdf(name: string): Promise<boolean>
  shareOffice(id: string): Promise<SharedDocument>
  sharedOffice(): Promise<SharedDocument[]>
  receiveOffice(hash: string): Promise<OfficeStatus>
  batchImages(input: ImageOptions): Promise<FileResult[]>
  convertMedia(profile: 'mp4' | 'wav'): Promise<boolean>
  provider(): Promise<ProviderStatus | null>
  saveProvider(input: ProviderInput): Promise<ProviderStatus>
  ask(input: { prompt: string; team?:boolean;plan?:boolean; activityId?: string; projectId?: string }): Promise<string>
  testProvider(): Promise<string>
  enroll(input:Enrollment): Promise<SyncStatus | null>
  team(input:TeamTask): Promise<any>
  room(input:{project:string;activity:string;action:'read'|'write'|'versions'|'restore';after?:number;epoch?:number;seed?:boolean;base?:number;revision?:number;update?:{operation:string;data:string}}): Promise<any>
  syncStatus(): Promise<SyncStatus | null>
  syncConfigure(input: SyncInput): Promise<SyncStatus | null>
  syncNow(): Promise<SyncStatus | null>
  syncResolve(input: { id: string; use: 'local' | 'remote' }): Promise<SyncStatus | null>
  updates(): Promise<UpdateStatus>
  update(input: 'check' | 'download' | 'install' | 'later' | 'stable' | 'beta'): Promise<UpdateStatus>
  backup(): Promise<boolean>
}
