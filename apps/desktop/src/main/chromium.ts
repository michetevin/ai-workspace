import { spawn } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createReadStream, existsSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { once } from 'node:events'
import { activityFileLimit } from '../../../../packages/domain/contracts.ts'

const key = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAi4Ic/mqZgNjoTISIjAWK3ta23hO/NDRgi3GT1espdnuiqthHC+24G7Qt9CAL1UIr76keSi2mJFb4CD73PgHxNMvUchjg9RLVu5hVeFI1z19+4rTaXO2efFLOvBam0ij3y3SwyGJPQraGgkePbFBPdgrIKFgtlEQk2nOk7wE/8z5jFW8AWXlv+iMTpOSpa6VQsU+rENkymMhfw8cayBUO8aG6goH+zsz87gN6PCQUf5l4/iVeSFs576W2teTf3c4wy4xsBaY3Xgj7STc3f1nHlK6j1vKJz1Lu6xGzTDojvPxYGvUr46P8t+qgYQ2nkw0U+n/wclfPs4C0lyYhDeG2dQIDAQAB'
const extensionId = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex')
  .slice(0, 32).replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)))
const origin = 'chrome-extension://' + extensionId
const manifest = {
  manifest_version: 3,
  name: 'AI Workspace',
  version: '0.6.0',
  key,
  icons: { 128: 'workspace-icon.png' },
  permissions: ['storage', 'tabs'],
  omnibox: { keyword: 'ws' },
  background: { service_worker: 'startup.js' },
  chrome_url_overrides: { newtab: 'newtab.html' },
  host_permissions: ['http://127.0.0.1/*'],
  cross_origin_embedder_policy: { value: 'require-corp' },
  cross_origin_opener_policy: { value: 'same-origin' },
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'none'; connect-src 'self' http://127.0.0.1:*; frame-src http://127.0.0.1:*; base-uri 'none'; form-action https:",
  },
}
const editorAssets = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['editor.css', 'text/css; charset=utf-8'],
  ['editor.js', 'text/javascript; charset=utf-8'],
  ['office-thread.js', 'text/javascript; charset=utf-8'],
])
const officeRuntime = new Map([
  ['soffice.js', 'text/javascript; charset=utf-8'],
  ['soffice.wasm', 'application/wasm'],
  ['soffice.data', 'application/octet-stream'],
  ['soffice.data.js.metadata', 'application/json'],
  ['zeta.js', 'text/javascript; charset=utf-8'],
])

async function serveEditor(response: ServerResponse, name: string, editorDir: string, runtime: string, parent = origin) {
  const mime = editorAssets.get(name) ?? officeRuntime.get(name)
  if (!mime) { response.writeHead(404).end(); return }
  response.setHeader('Content-Type', mime)
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
  response.setHeader('Cross-Origin-Resource-Policy', editorAssets.has(name) ? 'cross-origin' : 'same-origin')
  response.setHeader('Content-Security-Policy',
    "default-src 'none'; script-src 'self' 'unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' blob: data:; connect-src 'self' blob:; frame-ancestors " + parent + "; base-uri 'none'; form-action 'none'")
  if (editorAssets.has(name)) {
    try { response.end(await readFile(join(editorDir, name))) }
    catch { response.writeHead(404).end() }
    return
  }
  response.setHeader('Cache-Control', 'private, max-age=3600')
  const stream = createReadStream(join(runtime, name))
  stream.on('error', () => {
    if (response.headersSent) response.destroy()
    else response.writeHead(404).end()
  })
  response.on('close', () => stream.destroy())
  stream.pipe(response)
}

export async function launchChromium(
  executable: string, profile: string, assets: string, invoke: (channel: string, input: unknown) => unknown,
  debug = false, runtime?: string,
) {
  const token = randomBytes(32).toString('base64url')
  const hasEditor = runtime && Array.from(officeRuntime.keys()).every(file => existsSync(join(runtime, file)))
  let address: string
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.headers.host === address && request.method === 'GET' && request.url?.startsWith('/editor/') && hasEditor) {
      await serveEditor(response, request.url.slice('/editor/'.length), join(assets, 'editor'), runtime)
      return
    }
    const fileWrite = request.url === '/activity-file'
    if (request.headers.host !== address || request.headers.origin !== origin || (!fileWrite && request.url !== '/invoke')) {
      response.writeHead(403).end()
      return
    }
    response.setHeader('Access-Control-Allow-Origin', origin)
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Methods', 'POST')
      response.setHeader('Access-Control-Allow-Headers', 'authorization, content-type')
      response.writeHead(204).end()
      return
    }
    const auth = Buffer.from(request.headers.authorization ?? '')
    const expected = Buffer.from('Bearer ' + token)
    if (request.method !== 'POST' || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      response.writeHead(403).end()
      return
    }
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    try {
      const chunks: Buffer[] = []
      let size = 0
      const limit = fileWrite ? Math.ceil(activityFileLimit / 3) * 4 + 2048 : 64_000
      for await (const chunk of request) {
        size += chunk.length
        if (size > limit) {
          response.writeHead(413).end()
          return
        }
        chunks.push(chunk)
      }
      const { channel, input } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (typeof channel !== 'string' || channel === 'tools:browser') throw new Error('Unknown workspace operation.')
      if (fileWrite !== (channel === 'workspace:activity-file-write')) throw new Error('Unknown workspace operation.')
      const result = await invoke(channel, input)
      response.end(JSON.stringify({ result }))
    } catch (error) {
      console.error('Workspace request failed:', error instanceof Error ? error.name : 'UnknownError')
      const message = error instanceof Error ? error.message : 'The workspace operation failed.'
      response.writeHead(400).end(JSON.stringify({ error: message }))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const endpoint = server.address()
    if (!endpoint || typeof endpoint === 'string') throw new Error('The local workspace service could not start.')
    address = '127.0.0.1:' + endpoint.port
    const extension = join(profile, 'chromium-extension')
    await mkdir(extension, { recursive: true })
    await Promise.all([
      writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest)),
      writeFile(join(extension, 'connection.json'), JSON.stringify({
        url: 'http://' + address + '/invoke', token, editor: hasEditor ? 'http://' + address + '/editor/index.html' : null,
      })),
      ...['index.html', 'workspace-icon.png', 'newtab.html', 'newtab.js', 'workspace.css', 'workspace.js', 'chromium-bridge.js', 'office.html', 'office-tab.js', 'startup.js'].map(file =>
        copyFile(join(assets, file), join(extension, file))),
    ])
    const browserArgs = [
      '--user-data-dir=' + join(profile, 'chromium-profile'),
      '--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--disable-features=NtpFooter', '--no-first-run', '--no-default-browser-check',
      ...(debug ? ['--remote-debugging-port=0'] : []),
      '--new-window', 'chrome://newtab/',
    ]
    const open = () => spawn(executable, browserArgs, { stdio: 'ignore', windowsHide: true })
    const child = open()
    await once(child, 'spawn')
    return {
      close: () => { server.closeAllConnections(); server.close() },
      closed: once(child, 'exit'),
      newWindow: () => { const window = open(); window.on('error', console.error); window.unref() },
    }
  } catch (error) {
    server.close()
    throw error
  }
}

export async function startDesktopEditor(assets: string, runtime: string) {
  const server = createServer((req, res) => {
    const addr = server.address()
    if (!addr || typeof addr === 'string' || req.headers.host !== '127.0.0.1:' + addr.port || req.method !== 'GET') {
      res.writeHead(403).end()
      return
    }
    void serveEditor(res, (req.url ?? '').slice(1), join(assets, 'editor'), runtime, 'workspace://desktop')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('Office runtime failed to start.')
  return { url: 'http://127.0.0.1:' + addr.port + '/index.html', close: () => { server.close(); server.closeAllConnections() } }
}
