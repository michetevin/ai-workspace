import { mkdir, open, readdir, lstat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Workspace } from '../domain/contracts.ts'
import { writeJson } from './json-file.ts'

export class ProjectFolders {
  constructor(private readonly root: string) {}

  async open(workspace: Workspace, id: string) {
    const project = workspace.projects.find(item => item.id === id)
    if (!project) throw new Error('This project is no longer available.')
    const activities = workspace.activities.filter(item => item.projectId === project.id)
    const path = join(this.root, project.id)
    await mkdir(this.root, { recursive: true })
    await this.#directory(this.root)
    await this.#directory(path)
    await this.#directory(join(path, 'files'))
    const metadata = { project, activities }
    writeJson(join(path, 'workspace-context.json'), metadata)
    return { path, metadata }
  }

  async context(workspace: Workspace, id: string) {
    const { path, metadata } = await this.open(workspace, id)
    const files = join(path, 'files')
    const summary = metadata.activities.map(activity => ({
      title: activity.title, status: activity.status, deadline: activity.deadline, assignee: activity.assignee,
      description: activity.description, checklist: activity.checklist, comments: activity.comments.slice(-5),
    }))
    let content = JSON.stringify({ project: metadata.project, activities: summary }).slice(0, 14_000)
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
    const directory = await lstat(path)
    if (!directory.isDirectory() || directory.isSymbolicLink()) {
      throw new Error('The project folder must be a local directory.')
    }
  }
}
