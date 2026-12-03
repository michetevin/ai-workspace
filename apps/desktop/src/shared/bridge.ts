import type { WorkspaceApi } from '../../../../packages/domain/contracts.ts'
import type { ToolApi } from '../../../../packages/domain/tools.ts'

type Invoke = <T>(channel: string, input?: unknown) => Promise<T>

export const workspaceApi = (invoke: Invoke): WorkspaceApi => ({
  snapshot: () => invoke('workspace:snapshot'),
  homeFiles: () => invoke('workspace:home-files'),
  setup: input => invoke('workspace:setup', input),
  addProject: input => invoke('workspace:add-project', input),
  editProject: input => invoke('workspace:edit-project', input),
  saveActivity: input => invoke('workspace:activity-save', input),
  createFileActivity: input => invoke('workspace:activity-file-create', input),
  readActivityFile: input => invoke('workspace:activity-file-read', input),
  writeActivityFile: input => invoke('workspace:activity-file-write', input),
  addComment: input => invoke('workspace:activity-comment', input),
  openProjectFolder: id => invoke('workspace:open-project-folder', id),
  saveCategories: input => invoke('workspace:categories', input),
})

export const toolApi = (invoke: Invoke, browserChanged: ToolApi['browserChanged']): ToolApi => ({
  browser: input => invoke('tools:browser', input),
  browserChanged,
  runtimes: () => invoke('tools:runtimes'),
  importOffice: () => invoke('tools:office-import'),
  officeFiles: () => invoke('tools:office-list'),
  openOffice: id => invoke('tools:office-open', id),
  createProjectOffice: input => invoke('tools:create-project-office', input),
  projectDocuments: id => invoke('tools:project-documents', id),
  publishDocument: (projectId, id) => invoke('tools:publish-document', { projectId, id }),
  documentVersions: (projectId, id) => invoke('tools:document-versions', { projectId, id }),
  documentSession: (projectId, id) => invoke('tools:document-session', { projectId, id }),
  officeVersion: id => invoke('tools:office-version', id),
  exportPdf: id => invoke('tools:office-pdf', id),
  shareOffice: id => invoke('tools:office-share', id),
  sharedOffice: () => invoke('tools:office-team-list'),
  receiveOffice: hash => invoke('tools:office-team-receive', hash),
  batchImages: input => invoke('tools:image-batch', input),
  convertMedia: profile => invoke('tools:media-convert', profile),
  provider: () => invoke('tools:provider'),
  saveProvider: input => invoke('tools:provider-save', input),
  ask: input => invoke('tools:ask', input),
  testProvider: () => invoke('tools:provider-test'),
  syncStatus: () => invoke('tools:sync-status'),
  syncConfigure: input => invoke('tools:sync-configure', input),
  syncNow: () => invoke('tools:sync-now'),
  syncResolve: input => invoke('tools:sync-resolve', input),
  updates: () => invoke('tools:updates'),
  update: input => invoke('tools:update', input),
  backup: () => invoke('tools:backup'),
})
