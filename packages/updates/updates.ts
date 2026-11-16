import { app, BrowserWindow, dialog } from 'electron'
import { NsisUpdater } from 'electron-updater'
import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { WorkspaceStore } from '../storage/workspace.ts'
import { readJson, writeJson } from '../storage/json-file.ts'

const execute = promisify(execFile)
const buildTrust = z.object({ thumbprint: z.string().regex(/^[a-f0-9]{40}$/i) })
const preferences = z.object({ channel: z.enum(['stable', 'beta']), remindAt: z.number().min(0) })
type Preferences = z.infer<typeof preferences>
export type UpdateStatus = {
  installed: string; latest: string | null; channel: Preferences['channel']; notes: string;
  phase: 'idle' | 'checking' | 'available' | 'current' | 'downloading' | 'downloaded' | 'disabled' | 'error';
  progress: number; detail: string;
}

export class DesktopUpdates {
  #updater?: NsisUpdater
  #verifiedFile?: string
  #active = false
  #prefs: Preferences
  #state: UpdateStatus

  constructor(private readonly desktop: BrowserWindow, private readonly store: WorkspaceStore, private readonly profile: string) {
    const saved = preferences.safeParse(readJson(join(profile, 'updates.json')))
    this.#prefs = saved.success ? saved.data : { channel: app.getVersion().includes('-') ? 'beta' : 'stable', remindAt: 0 }
    this.#state = { installed: app.getVersion(), latest: null, channel: this.#prefs.channel, notes: '',
      phase: 'disabled', progress: 0, detail: 'This build does not have a signed update feed.' }
    if (!app.isPackaged || process.platform !== 'win32') return
    try {
      const trust = buildTrust.parse(readJson(join(process.resourcesPath, 'update-trust.json')))
      const config = readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8')
      if (!/^provider:\s*github\s*$/m.test(config) || !/^publisherName:\s*(?:[^\s\[]|\[)/m.test(config)) return
      this.#activate(trust.thumbprint.toUpperCase())
    } catch { /* Unsigned builds keep manual installation available. */ }
  }

  status() { return this.#state }

  async command(raw: unknown): Promise<UpdateStatus> {
    const operation = z.enum(['check', 'download', 'install', 'later', 'stable', 'beta']).parse(raw)
    if (operation === 'later') {
      this.#prefs.remindAt = Date.now() + 24 * 60 * 60 * 1000
      this.#save()
      return this.status()
    }
    const update = this.#updater
    if (!update || this.#active) return this.status()
    this.#active = true
    try {
      if (operation === 'check') await update.checkForUpdates()
      if (operation === 'download' && this.#state.phase === 'available') await update.downloadUpdate()
      if (operation === 'stable' || operation === 'beta') {
        if (this.#state.phase === 'downloaded') throw new Error('Restart the app before switching channels after a download.')
        this.#prefs.channel = operation
        this.#applyChannel()
        this.#save()
        this.#state = { ...this.#state, latest: null, phase: 'idle', notes: '', progress: 0, detail: '' }
      }
      if (operation === 'install' && this.#state.phase === 'downloaded' && this.#verifiedFile) {
        const confirmation = await dialog.showMessageBox(this.desktop, {
          type: 'question', buttons: ['Restart and install', 'Later'], defaultId: 1, cancelId: 1,
          title: 'Install AI Workspace update', message: 'Save and close any open documents before restarting.',
        })
        if (confirmation.response !== 0) return this.status()
        const error = await update.verifyUpdateCodeSignature([], this.#verifiedFile)
        if (error) throw new Error(error)
        const directory = join(this.profile, 'backups')
        mkdirSync(directory, { recursive: true })
        this.store.backup(join(directory, 'before-update-' + Date.now() + '.sqlite'))
        update.quitAndInstall(false, true)
      }
    } catch {
      this.#state = { ...this.#state, phase: 'error', detail: 'The update could not complete. Check the connection and signed installer.' }
    } finally { this.#active = false }
    return this.status()
  }

  #activate(thumbprint: string) {
    const updater = new NsisUpdater()
    this.#updater = updater
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.disableWebInstaller = true
    updater.verifyUpdateCodeSignature = async (_publishers, path) => {
      try {
        const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        const program = "$ErrorActionPreference='Stop'; $s=Get-AuthenticodeSignature -LiteralPath $env:AIWS_UPDATE_FILE; if ($s.Status -ne 'Valid' -or $s.SignatureType -ne 'Authenticode') { exit 7 }; $s.SignerCertificate.Thumbprint"
        const { stdout } = await execute(shell, ['-NoProfile', '-NonInteractive', '-Command', program], {
          env: { ...process.env, AIWS_UPDATE_FILE: path }, timeout: 25_000, windowsHide: true, maxBuffer: 32_000,
        })
        return stdout.trim().toUpperCase() === thumbprint ? null : 'The update publisher could not be verified.'
      } catch { return 'The update publisher could not be verified.' }
    }
    this.#applyChannel()
    this.#state = { ...this.#state, phase: 'idle', detail: '' }
    updater.on('checking-for-update', () => { this.#state = { ...this.#state, phase: 'checking', detail: '' } })
    updater.on('update-available', info => {
      const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes : info.releaseNotes?.map(note => note.note).join('\n')
      this.#state = { ...this.#state, phase: 'available', latest: info.version, notes: (notes ?? '').slice(0, 16_000), progress: 0 }
    })
    updater.on('update-not-available', () => { this.#state = { ...this.#state, phase: 'current', latest: null, notes: '', progress: 0 } })
    updater.on('download-progress', progress => { this.#state = { ...this.#state, phase: 'downloading', progress: progress.percent } })
    updater.on('update-downloaded', event => {
      this.#verifiedFile = event.downloadedFile
      this.#state = { ...this.#state, phase: 'downloaded', progress: 100 }
    })
    updater.on('error', error => {
      this.#state = { ...this.#state, phase: 'error', detail: 'Update service error ' + (error.name || 'error').slice(0, 100) }
    })
    const background = () => {
      if (Date.now() >= this.#prefs.remindAt && ['idle', 'current', 'error'].includes(this.#state.phase)) void this.command('check')
    }
    const startup = setTimeout(background, 30_000)
    const timer = setInterval(background, 60 * 60 * 1000)
    app.once('before-quit', () => { clearTimeout(startup); clearInterval(timer) })
  }

  #applyChannel() {
    if (!this.#updater) return
    this.#updater.allowPrerelease = this.#prefs.channel === 'beta'
    this.#updater.channel = this.#prefs.channel === 'beta' ? 'beta' : 'latest'
    this.#updater.allowDowngrade = false
    this.#state.channel = this.#prefs.channel
  }

  #save() { writeJson(join(this.profile, 'updates.json'), this.#prefs) }
}
