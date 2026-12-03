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
const office = process.env.AIWS_ZETA_DIR
const officeFiles = ['soffice.js', 'soffice.wasm', 'soffice.data', 'soffice.data.js.metadata', 'zeta.js',
  'LICENSE.zetajs.txt', 'COPYING.MPL', 'COPYING.LGPL']
if (!office || !officeFiles.every(file => existsSync(join(office, file)))) {
  throw new Error('Set AIWS_ZETA_DIR to the prepared browser-office runtime directory.')
}

module.exports = {
  ...build,
  appId: 'org.aiworkspace.chromium.preview',
  productName: 'AI Workspace Chromium Preview',
  extraResources: [
    { from: resolve(runtimes), to: 'runtimes', filter: ['**/*', '!libreoffice/LibreOffice.msi'] },
    { from: resolve(browser), to: 'chromium', filter: ['**/*', '!setup.exe', '!interactive_ui_tests.exe'] },
    { from: resolve(office), to: 'zeta-office', filter: officeFiles },
  ],
  win: { ...build.win, icon: 'apps/desktop/workspace.ico' },
  nsis: { ...build.nsis, installerIcon: 'apps/desktop/workspace.ico', uninstallerIcon: 'apps/desktop/workspace.ico' },
  artifactName: '${productName} Setup ${version}.${ext}',
}
