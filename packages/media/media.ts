import { BrowserWindow, dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { tmpdir } from 'node:os'
import { z } from 'zod'
import type { FileResult, ImageOptions } from '../domain/tools.ts'
import { runRuntime, type runtimePaths } from '../modules/runtime.ts'

const imageTypes = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff']
const mediaTypes = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'wav', 'mp3', 'aac', 'm4a', 'ogg', 'flac']
const imageResult = z.array(z.object({ name: z.string(), success: z.boolean(), reason: z.string().optional() })).max(120)

export class MediaTools {
  #working = false
  constructor(private readonly owner: BrowserWindow, private readonly runtime: ReturnType<typeof runtimePaths>) {}

  async batch(options: ImageOptions): Promise<FileResult[]> {
    if (this.#working) throw new Error('A media operation is already running.')
    this.#working = true
    try {
      const input = await dialog.showOpenDialog(this.owner, {
        title: 'Choose images to process', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Images', extensions: imageTypes }],
      })
      if (input.canceled) return []
      if (input.filePaths.length > 120 || options.width * options.height > 32_000_000) {
        throw new Error('Choose up to 120 files and an output size under 32 megapixels.')
      }
      const destination = await dialog.showOpenDialog(this.owner, {
        title: 'Choose where to save the edited copies', properties: ['openDirectory'],
      })
      if (destination.canceled) return []
      const output = join(destination.filePaths[0], 'AI Workspace images ' + randomUUID().slice(0, 8))
      await mkdir(output)
      const temp = await mkdtemp(join(tmpdir(), 'ai-workspace-images-'))
      const inputPath = join(temp, 'job.json')
      const outputPath = join(temp, 'result.json')
      try {
        await writeFile(inputPath, JSON.stringify({ files: input.filePaths, output, options }), { flag: 'wx' })
        await runRuntime(this.runtime.python, ['-I', '-B', this.runtime.photoWorker, inputPath, outputPath], 240_000)
        return imageResult.parse(JSON.parse(await readFile(outputPath, 'utf8')))
      } finally { await rm(temp, { recursive: true, force: true }).catch(() => {}) }
    } finally { this.#working = false }
  }

  async convert(profile: 'mp4' | 'wav') {
    if (this.#working) throw new Error('A media operation is already running.')
    this.#working = true
    try {
      const source = await dialog.showOpenDialog(this.owner, {
        title: 'Choose a media file', properties: ['openFile'],
        filters: [{ name: 'Video and audio', extensions: mediaTypes }],
      })
      if (source.canceled) return false
      const file = source.filePaths[0]
      if (!mediaTypes.includes(extname(file).slice(1).toLowerCase()) || !(await stat(file)).isFile()) {
        throw new Error('Choose a supported local media file.')
      }
      const destination = await dialog.showSaveDialog(this.owner, {
        title: 'Save a converted copy', defaultPath: 'Converted.' + profile,
        filters: [{ name: profile.toUpperCase(), extensions: [profile] }],
      })
      if (destination.canceled || !destination.filePath) return false
      const output = destination.filePath
      const preset = profile === 'mp4'
        ? ['-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'aac', '-movflags', '+faststart']
        : ['-map', '0:a:0', '-vn', '-c:a', 'pcm_s16le']
      await runRuntime(this.runtime.ffmpeg, [
        '-nostdin', '-v', 'error', '-n', '-protocol_whitelist', 'file,pipe', '-i', file,
        ...preset, '-f', profile, output,
      ], 600_000)
      return true
    } finally { this.#working = false }
  }
}
