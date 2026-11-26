const { existsSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { build } = require('../package.json')

const browser = process.env.AIWS_CHROMIUM_DIR
if (!browser || !existsSync(join(browser, 'chrome.exe')) || !existsSync(join(browser, 'LICENSE.chromium.txt'))) {
  throw new Error('Set AIWS_CHROMIUM_DIR to a Chromium build that includes its license.')
}
const runtimes = process.env.AIWS_RUNTIMES_DIR
if (!runtimes || !existsSync(join(runtimes, 'libreoffice', 'program', 'soffice.exe'))) {
  throw new Error('Set AIWS_RUNTIMES_DIR to the prepared Windows runtimes.')
}

module.exports = {
  ...build,
  appId: 'org.aiworkspace.chromium.preview',
  productName: 'AI Workspace Chromium Preview',
  extraResources: [
    { from: resolve(runtimes), to: 'runtimes' },
    { from: resolve(browser), to: 'chromium', filter: ['**/*', '!setup.exe', '!interactive_ui_tests.exe'] },
  ],
  artifactName: '${productName} Setup ${version}.${ext}',
}
