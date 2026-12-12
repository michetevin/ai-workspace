import { DiskLayout } from './disk-layout.ts'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readdir, lstat, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { activityFileLimit, type ActivityFile, type ActivityFileTarget, type Workspace } from '../domain/contracts.ts'
import { writeJson } from './json-file.ts'

export class ProjectFolders {
  readonly #writes = new Set<string>()
  readonly #root: string
  readonly layout?: DiskLayout
  constructor(root: string, visibleRoot?: string) {
    this.#root = root
    if (visibleRoot) this.layout = new DiskLayout(visibleRoot,root)
  }
  refresh(workspace: Workspace) { return this.layout?.refresh(workspace) }

  async open(workspace: Workspace, id: string) {
    const project = workspace.projects.find(item => item.id === id)
    if (!project) throw new Error('This project is no longer available.')
    const activities = workspace.activities.filter(item => item.projectId === project.id)
    const path = join(this.#root, project.id)
    await mkdir(this.#root, { recursive: true })
    await this.#directory(this.#root)
    await this.#directory(path)
    await this.#directory(join(path, 'files'))
    const metadata = { project, activities }
    writeJson(join(path, 'workspace-context.json'), metadata)
    return { path:this.refresh(workspace)?.get(id) ?? path, metadata }
  }

  async createActivityFile(workspace: Workspace, target: ActivityFileTarget, file: ActivityFile, bytes: Buffer, parentActivityId?: string, title?: string) {
    if (this.layout) {
      const activity = workspace.activities.find(a=>a.id===target.id)
      const next = activity ? workspace : {...workspace, activities:[...workspace.activities,
        {...target, file, title:title ?? file.name, parentActivityId} as Workspace['activities'][number]]}
      const dest=this.layout.refresh(next).get(target.id)!
      await writeFile(dest,bytes,{flag:'wx'})
      return dest
    }
    const { path } = await this.open(workspace, target.projectId)
    const directory = join(path, 'files', target.id)
    await this.#directory(directory)
    const destination = join(directory, file.name)
    await writeFile(destination, bytes, { flag: 'wx' })
    return destination
  }

  async readActivityFile(workspace: Workspace, target: ActivityFileTarget) {
    const path = await this.#activityFilePath(workspace, target)
    const bytes = await this.#readFile(path)
    return { content: bytes.toString('base64'), revision: this.#revision(bytes) }
  }

  async writeActivityFile(workspace: Workspace, target: ActivityFileTarget, revision: string, bytes: Buffer) {
    const path = await this.#activityFilePath(workspace, target)
    if (this.#writes.has(path)) throw new Error('A save is in progress. Try again in a moment.')
    this.#writes.add(path)
    const temporary = path + '.' + randomUUID() + '.tmp'
    try {
      if (this.#revision(await this.#readFile(path)) !== revision) {
        throw new Error('This file changed since you opened it. Reload the tab before saving again.')
      }
      await writeFile(temporary, bytes, { flag: 'wx' })
      await rename(temporary, path)
      return { revision: this.#revision(bytes) }
    } finally {
      this.#writes.delete(path)
      await unlink(temporary).catch(() => {})
    }
  }

  async #activityFilePath(workspace: Workspace, target: ActivityFileTarget) {
    const activity = workspace.activities.find(item => item.id === target.id && item.projectId === target.projectId)
    if (!activity?.file) throw new Error('This activity file is unavailable.')
    if(this.layout) return this.layout.refresh(workspace).get(target.id)!
    const base = join(this.#root, target.projectId)
    const files = join(base, 'files')
    const folder = join(files, activity.id)
    for (const directory of [this.#root, base, files, folder]) await this.#checkDirectory(directory)
    return join(folder, activity.file.name)
  }

  async #readFile(path: string) {
    const stat = await lstat(path)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > activityFileLimit) {
      throw new Error('This editor accepts local files up to 20 MB.')
    }
    const data = await readFile(path)
    if (data.byteLength > activityFileLimit) throw new Error('This editor accepts local files up to 20 MB.')
    return data
  }

  #revision(bytes: Buffer) { return createHash('sha256').update(bytes).digest('hex') }

  async context(workspace: Workspace, id: string, activityId?: string) {
    const { path, metadata } = await this.open(workspace, id)
    const files = this.layout ? path : join(path, 'files')
    let relevant = metadata.activities
    if (activityId) {
      if (!relevant.some(a => a.id === activityId)) throw new Error('This activity is unavailable.')
      const included = new Set([activityId])
      for (const parent of included) {
        for (const child of relevant) if (child.parentActivityId === parent) included.add(child.id)
      }
      relevant = relevant.filter(a => included.has(a.id))
    }
    const summary = relevant.map(activity => ({
      title: activity.title, status: activity.status, deadline: activity.deadline, assignee: activity.assignee,
      description: activity.description, file: activity.file?.name, checklist: activity.checklist, comments: activity.comments.slice(-5),
    }))
    let content = JSON.stringify({ project: metadata.project, activities: summary }).slice(0, 14_000)
    if (activityId) return content
    let remaining = 8_000
    const entries = await readdir(files, { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 100)) {
      if (remaining <= 0) break
      if (!entry.isFile() || !['.txt', '.md', '.csv'].includes(extname(entry.name).toLowerCase())) continue
      const file = join(files, entry.name)
      if (!(await lstat(file).catch(() => null))?.isFile()) continue
      const handle = await open(file, 'r').catch(() => null)
      if (!handle) continue
      try {
        const buffer = Buffer.alloc(Math.min(remaining, 2_000))
        const { bytesRead } = await handle.read(buffer)
        const text = buffer.subarray(0, bytesRead).toString('utf8')
        content += '\n\nProject file (' + entry.name + ')\n' + text
        remaining -= bytesRead
      } finally { await handle.close() }
    }
    return content
  }

  async #directory(path: string) {
    await mkdir(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
    await this.#checkDirectory(path)
  }

  async #checkDirectory(path: string) {
    const directory = await lstat(path)
    if (!directory.isDirectory() || directory.isSymbolicLink()) {
      throw new Error('The project folder must be a local directory.')
    }
  }
}
