import { BrowserWindow, dialog } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, constants } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { z } from 'zod'
import type { OfficeStatus } from '../domain/tools.ts'
import { available, runRuntime, type runtimePaths } from '../modules/runtime.ts'
import { documentName, fileLimit, type SharedDocument } from '../sync/contract.ts'

const formats = ['odt', 'ods', 'odp', 'docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'rtf', 'txt', 'csv']
const supported = (path: string) => formats.includes(extname(path).slice(1).toLowerCase())
const maxBytes = 300 * 1024 * 1024

async function digest(file: string) {
  const hash = createHash('sha256')
  for await (const part of createReadStream(file)) hash.update(part)
  return hash.digest('hex')
}

export class OfficeLibrary {
  readonly #busy = new Set<string>()

  constructor(
    private readonly owner: BrowserWindow, private readonly root: string,
    private readonly runtime: ReturnType<typeof runtimePaths>,
  ) {}

  async #read(id: string) {
    const dir = join(this.root, z.uuid().parse(id))
    const file = (await readdir(dir, { withFileTypes: true })).find(item => item.isFile() && supported(item.name))
    if (!file) throw new Error('This document is no longer in the library.')
    return { dir, name: file.name, path: join(dir, file.name) }
  }

  async list(): Promise<OfficeStatus[]> {
    await mkdir(this.root, { recursive: true })
    const entries = await readdir(this.root, { withFileTypes: true })
    const found: OfficeStatus[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !z.uuid().safeParse(entry.name).success) continue
      const file = await this.#read(entry.name).catch(() => null)
      if (!file) continue
      const versions = join(file.dir, 'versions')
      found.push({ id: entry.name, name: file.name, size: (await stat(file.path)).size,
        versions: await available(versions) ? (await readdir(versions)).length : 0 })
    }
    return found.sort((a, b) => a.name.localeCompare(b.name))
  }

  async import() {
    const selection = await dialog.showOpenDialog(this.owner, {
      title: 'Import an office document', properties: ['openFile'],
      filters: [{ name: 'Office documents', extensions: formats }],
    })
    if (selection.canceled) return null
    const source = selection.filePaths[0]
    const info = await stat(source)
    if (!supported(source) || !info.isFile() || info.size > maxBytes) throw new Error('Choose a supported file under 300 MB.')
    const id = randomUUID()
    const dir = join(this.root, id)
    await mkdir(dir, { recursive: true })
    const name = basename(source)
    await copyFile(source, join(dir, name), constants.COPYFILE_EXCL)
    return { id, name, size: info.size, versions: 0 }
  }

  async shareable(id: string) {
    const file = await this.#read(id)
    if ((await stat(file.path)).size > fileLimit) throw new Error('Share documents under 20 MB.')
    return { name: documentName.parse(file.name), bytes: await readFile(file.path) }
  }

  async receive(metadata: SharedDocument, bytes: Buffer) {
    const name = documentName.parse(metadata.name)
    const id = randomUUID()
    const dir = join(this.root, id)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, name), bytes, { flag: 'wx' })
    return { id, name, size: bytes.length, versions: 0 }
  }

  async checkpoint(id: string) {
    const file = await this.#read(id)
    if ((await stat(file.path)).size > maxBytes) throw new Error('Document exceeds the library size limit.')
    const versions = join(file.dir, 'versions')
    await mkdir(versions, { recursive: true })
    const key = await digest(file.path)
    const destination = join(versions, key + extname(file.name))
    if (!await available(destination)) {
      await copyFile(file.path, destination, constants.COPYFILE_EXCL).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      })
      if (await digest(destination) !== key) {
        await unlink(destination)
        throw new Error('The document changed while saving a version. Save or close the editor and retry.')
      }
    }
    return this.list()
  }

  async open(id: string) {
    if (this.#busy.has(id)) throw new Error('This document is already opening.')
    this.#busy.add(id)
    try {
      if (!await available(this.runtime.office)) throw new Error('LibreOffice is missing from this installation.')
      const file = await this.#read(id)
      await this.checkpoint(id)
      const profile = pathToFileURL(join(this.root, 'editor-profile')).href
      const child = spawn(this.runtime.office, ['-env:UserInstallation=' + profile, '--norestore', '--', file.path], {
        detached: true, stdio: 'ignore', windowsHide: false,
      })
      await new Promise<void>((resolve, reject) => {
        child.once('error', reject)
        child.once('spawn', resolve)
      })
      child.unref()
    } finally { this.#busy.delete(id) }
  }

  async exportPdf(id: string) {
    const file = await this.#read(id)
    const selection = await dialog.showSaveDialog(this.owner, {
      defaultPath: basename(file.name, extname(file.name)) + '.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (selection.canceled || !selection.filePath) return false
    const output = join(file.dir, 'export-' + randomUUID())
    const profile = pathToFileURL(join(output, 'profile'))
    await mkdir(fileURLToPath(profile), { recursive: true })
    try {
      await runRuntime(this.runtime.officeConsole, [
        '-env:UserInstallation=' + profile.href, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', output, file.path,
      ], 120_000)
      const result = join(output, basename(file.name, extname(file.name)) + '.pdf')
      if (!await available(result)) throw new Error('LibreOffice produced no PDF.')
      await copyFile(result, selection.filePath)
      await unlink(result)
      return true
    } finally { await rm(output, { recursive: true, force: true }).catch(() => {}) }
  }
}
