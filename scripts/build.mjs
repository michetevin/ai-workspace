import { build } from 'esbuild'
import { copyFile, cp, mkdir, rm } from 'node:fs/promises'

const desktop = 'apps/desktop/src'
await rm('dist', { recursive: true, force: true })
await mkdir('dist/ui', { recursive: true })

await Promise.all([
  build({
    entryPoints: { main: desktop + '/main/index.ts', preload: desktop + '/preload/index.ts' },
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
    bundle: true,
    external: ['electron', 'electron-updater'],
    platform: 'node',
    target: 'node24',
    format: 'cjs',
  }),
  build({
    entryPoints: ['workspace.tsx', 'chromium-bridge.ts', 'office-tab.ts'].map(file => desktop + '/renderer/' + file),
    outdir: 'dist/ui',
    bundle: true,
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: true,
  }),
  copyFile(desktop + '/renderer/index.html', 'dist/ui/index.html'),
  copyFile(desktop + '/renderer/office.html', 'dist/ui/office.html'),
  ...['tabs.js','tabs.html','newtab.html', 'newtab.js', 'workspace-icon.png'].map(file => copyFile(desktop + '/renderer/' + file, 'dist/ui/' + file)),
  copyFile(desktop + '/renderer/startup.js', 'dist/ui/startup.js'),
  cp(desktop + '/renderer/editor', 'dist/ui/editor', { recursive: true }),
])
