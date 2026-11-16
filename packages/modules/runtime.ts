import { access } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'

const execute = promisify(execFile)
export async function available(path: string) {
  try { await access(path); return true } catch { return false }
}

export function runtimePaths(root: string) {
  return {
    office: join(root, 'libreoffice', 'program', 'soffice.exe'),
    officeConsole: join(root, 'libreoffice', 'program', 'soffice.com'),
    python: join(root, 'python', 'python.exe'),
    photoWorker: join(root, 'workers', 'images.py'),
    ffmpeg: join(root, 'ffmpeg', 'bin', 'ffmpeg.exe'),
  }
}

export async function runRuntime(executable: string, args: string[], timeout: number) {
  if (!await available(executable)) throw new Error('This tool requires the bundled Windows runtime.')
  try {
    return await execute(executable, args, { timeout, windowsHide: true, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' })
  } catch (error) {
    if ((error as { killed?: boolean }).killed) throw new Error('The processing time limit was reached.')
    throw new Error('The bundled tool could not complete this operation.')
  }
}
