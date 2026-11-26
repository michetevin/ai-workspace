const { app, dialog, webContents } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createServer } = require('node:http')

let captured = ''
const server = createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/api/chat') {
    request.setEncoding('utf8')
    request.on('data', part => { captured += part })
    request.on('end', () => {
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ message: { content: 'Test provider reply' } }))
    })
    return
  }
  response.setHeader('Content-Type', 'text/html')
  response.end('<title>Workspace browser test</title><p>Local page</p>')
})
const listening = new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
server.unref()

app.setPath('userData', mkdtempSync(join(tmpdir(), 'ai-workspace-smoke-')))
function fail(error) {
  console.error(error)
  app.exit(1)
}
dialog.showErrorBox = (title, message) => fail(title + ': ' + message)
const deadline = setTimeout(() => fail('Electron smoke test timed out.'), 30_000)

app.once('browser-window-created', (_event, window) => {
  window.hide()
  const run = command => window.webContents.executeJavaScript(command)
  async function waitFor(expression) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (await run(expression)) return
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw new Error('Expected UI state: ' + expression)
  }

  window.webContents.once('did-finish-load', async () => {
    try {
      await waitFor("document.querySelector('h1')?.textContent === 'Create your organization'")
      assert.equal(await run("typeof window.require === 'undefined' && typeof window.workspace.snapshot === 'function'"), true)
      await run(`(() => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        const values = ['Test Organization', 'Community', 'en', 'ZA', 'Test Admin', 'admin@example.test']
        document.querySelectorAll('form input').forEach((input, index) => {
          setValue.call(input, values[index])
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
        document.querySelector('form').requestSubmit()
      })()`)
      await waitFor("document.querySelector('h1')?.textContent === 'Choose your workspace theme'")
      await run("document.querySelector('form').requestSubmit()")
      await waitFor("document.querySelector('h1')?.textContent === 'Projects'")
      await run("[...document.querySelectorAll('button')].find(button => button.textContent === 'New project').click()")
      await waitFor("document.querySelector('.editor [name=title]')")
      await run("document.querySelector('.editor [name=title]').value = 'Smoke test project'; document.querySelector('.editor').requestSubmit()")
      await waitFor("document.querySelector('.project-title h2')?.textContent === 'Smoke test project'")
      const snapshot = await run('window.workspace.snapshot()')
      assert.equal(snapshot.organization.name, 'Test Organization')
      assert.equal(snapshot.recent[0].action, 'Project created')
      await listening
      const endpoint = 'http://127.0.0.1:' + server.address().port
      await run(`window.workspaceTools.saveProvider({provider:'Ollama',model:'mock',key:'',dailyRequests:2,outputTokens:100,endpoint:${JSON.stringify(endpoint)}})`)
      assert.equal(await run(`window.workspaceTools.ask({prompt:'Help plan',projectId:${JSON.stringify(snapshot.projects[0].id)}})`), 'Test provider reply')
      assert.match(captured, /Smoke test project/)
      assert.doesNotMatch(captured, /admin@example\.test/)
      await run(`window.workspaceTools.browser({operation:'navigate',url:${JSON.stringify(endpoint)}})`)
      await waitFor("(async()=> (await window.workspaceTools.browser({operation:'state'})).tabs.some(tab=>tab.title==='Workspace browser test'))()")
      const embedded = webContents.getAllWebContents().find(page => page.getURL().startsWith(endpoint))
      assert.ok(embedded)
      assert.equal(await embedded.executeJavaScript("typeof require === 'undefined' && typeof window.workspaceTools === 'undefined'"), true)
      clearTimeout(deadline)
      console.log('Electron workspace smoke test passed.')
      app.quit()
    } catch (error) { fail(error) }
  })
})

require('../dist/main.cjs')
