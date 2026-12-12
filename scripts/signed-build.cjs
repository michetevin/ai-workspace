const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const manifest = require('../package.json')
const chromium = require('./chromium-preview-build.cjs')

const feed = process.env.AIWS_UPDATE_REPOSITORY ?? ''
const publisher = process.env.AIWS_UPDATE_PUBLISHER ?? ''
const thumbprint = (process.env.AIWS_UPDATE_THUMBPRINT ?? '').replace(/\s/g, '')
if (!/^[\w.-]+\/[\w.-]+$/.test(feed) || !publisher.includes('CN=') ||
    !/^[a-f0-9]{40}$/i.test(thumbprint) || !process.env.CSC_LINK || !process.env.CSC_KEY_PASSWORD) {
  throw new Error('A public release feed, publisher DN, certificate thumbprint, and signing credentials are required.')
}

const trustFile = join('runtimes', 'update-trust.json')
writeFileSync(trustFile, JSON.stringify({ thumbprint }))
const [owner, repo] = feed.split('/')
const channel = manifest.version.includes('-') ? 'beta' : 'latest'
module.exports = {
  ...chromium,
  forceCodeSigning: true,
  extraResources: [...chromium.extraResources, { from: trustFile, to: 'update-trust.json' }],
  publish: { provider: 'github', owner, repo, channel, private: false },
  win: {
    ...chromium.win,
    verifyUpdateCodeSignature: true,
    signtoolOptions: { publisherName: [publisher] },
  },
}
