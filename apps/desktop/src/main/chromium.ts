import { spawn } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { once } from 'node:events'

const key = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAi4Ic/mqZgNjoTISIjAWK3ta23hO/NDRgi3GT1espdnuiqthHC+24G7Qt9CAL1UIr76keSi2mJFb4CD73PgHxNMvUchjg9RLVu5hVeFI1z19+4rTaXO2efFLOvBam0ij3y3SwyGJPQraGgkePbFBPdgrIKFgtlEQk2nOk7wE/8z5jFW8AWXlv+iMTpOSpa6VQsU+rENkymMhfw8cayBUO8aG6goH+zsz87gN6PCQUf5l4/iVeSFs576W2teTf3c4wy4xsBaY3Xgj7STc3f1nHlK6j1vKJz1Lu6xGzTDojvPxYGvUr46P8t+qgYQ2nkw0U+n/wclfPs4C0lyYhDeG2dQIDAQAB'
const extensionId = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex')
  .slice(0, 32).replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)))
const origin = 'chrome-extension://' + extensionId
const manifest = {
  manifest_version: 3,
  name: 'AI Workspace',
  version: '0.3.0',
  key,
  permissions: ['storage'],
  background: { service_worker: 'startup.js' },
  chrome_url_overrides: { newtab: 'index.html' },
  host_permissions: ['http://127.0.0.1/*'],
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'none'; connect-src 'self' http://127.0.0.1:*; base-uri 'none'; form-action https:",
  },
}

export async function launchChromium(
  executable: string, profile: string, assets: string, invoke: (channel: string, input: unknown) => unknown,
  debug = false,
) {
  const token = randomBytes(32).toString('base64url')
  let address: string
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.headers.host !== address || request.headers.origin !== origin || request.url !== '/invoke') {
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
      for await (const chunk of request) {
        size += chunk.length
        if (size > 64_000) {
          response.writeHead(413).end()
          return
        }
        chunks.push(chunk)
      }
      const { channel, input } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (typeof channel !== 'string' || channel === 'tools:browser') throw new Error('Unknown workspace operation.')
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
      writeFile(join(extension, 'connection.json'), JSON.stringify({ url: 'http://' + address + '/invoke', token })),
      ...['index.html', 'workspace.css', 'workspace.js', 'chromium-bridge.js', 'office.html', 'office-tab.js', 'startup.js'].map(file =>
        copyFile(join(assets, file), join(extension, file))),
    ])
    const browserArgs = [
      '--user-data-dir=' + join(profile, 'chromium-profile'),
      '--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--no-first-run', '--no-default-browser-check',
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
