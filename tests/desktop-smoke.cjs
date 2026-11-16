const { app, dialog } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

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
      await run("document.querySelector('[name=title]').value = 'Smoke test project'; document.querySelector('form').requestSubmit()")
      await waitFor("document.querySelector('.project-title h2')?.textContent === 'Smoke test project'")
      const snapshot = await run('window.workspace.snapshot()')
      assert.equal(snapshot.organization.name, 'Test Organization')
      assert.equal(snapshot.recent[0].action, 'Project created')
      clearTimeout(deadline)
      console.log('Electron workspace smoke test passed.')
      app.quit()
    } catch (error) { fail(error) }
  })
})

require('../dist/main.cjs')
