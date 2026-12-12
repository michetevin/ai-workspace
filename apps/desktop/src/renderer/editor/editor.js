'use strict'

const host = decodeURIComponent(location.hash.slice(1))
const canvas = document.querySelector('canvas')
let officePort
let filePath
let ready = false

function send(type, data = {}, transfer = []) {
  parent.postMessage({ type, ...data }, host, transfer)
}

if ((host === 'workspace://desktop' || /^chrome-extension:\/\/[a-p]{32}$/.test(host)) && parent !== window) {
  if (!crossOriginIsolated) {
    send('editor-error', { message: 'The browser could not start the isolated Office editor.' })
  } else {
    initialize()
  }
}

function initialize() {
  globalThis.Module = {
    canvas,
    uno_scripts: ['./zeta.js', './office-thread.js'],
    onAbort: () => send('editor-error', { message: 'LibreOffice could not start in this tab.' }),
  }
  addEventListener('message', event => {
    if (event.source !== parent || event.origin !== host || !officePort) return
    const { type, name, bytes } = event.data ?? {}
    try {
      if (type === 'open-file' && !filePath && bytes instanceof ArrayBuffer) {
        const extension = /\.(odt|ods|odp|docx|xlsx|pptx)$/i.exec(name)?.[1]
        if (!extension) throw new Error('This file format is unavailable.')
        filePath = '/tmp/workspace-activity.' + extension.toLowerCase()
        globalThis.FS.writeFile(filePath, new Uint8Array(bytes))
        officePort.postMessage({ type: 'open', path: filePath })
      } else if(ready && type==='live-exchange') {
        officePort.postMessage({type,request:event.data.request,expected:event.data.expected,desired:event.data.desired})
      } else if (ready && (type === 'command' || type === 'layout')) {
        officePort.postMessage({ type, value: event.data.value })
        canvas.focus()
      } else if (type === 'save-file' && ready) {
        officePort.postMessage({ type: 'save' })
      }
    } catch {
      send('editor-error', { message: 'LibreOffice could not read this activity file.' })
    }
  })
  addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      event.stopImmediatePropagation()
      send('workspace-search')
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (ready) send('save-request')
    }
  }, true)
  canvas.addEventListener('wheel', event => event.preventDefault(), { passive: false })
  addEventListener('selectstart', event => event.preventDefault())
  const runtime = document.createElement('script')
  runtime.src = './soffice.js'
  runtime.onerror = () => send('editor-error', { message: 'The LibreOffice browser runtime could not load.' })
  runtime.onload = async () => {
    try {
      officePort = await globalThis.Module.uno_main
      officePort.onmessage = ({ data }) => {
        if (data.type === 'booted') send('editor-booted')
        if (data.type === 'ready') {
          ready = true
          canvas.dataset.ready = ''
          dispatchEvent(new Event('resize'))
          send('editor-ready')
        }
        if(data.type==='live-result') send('live-result',data)
        if (data.type === 'layout') {
          send('editor-layout', { full: data.full })
          dispatchEvent(new Event('resize'))
        }
        if (data.type === 'tool-error') send('editor-error', { message: 'This tool is unavailable for the current selection.' })
        if (data.type === 'modified') send('editor-modified', { editVersion: data.editVersion })
        if (data.type === 'save-error' || data.type === 'open-error') {
          send('editor-error', { message: data.type === 'save-error'
            ? 'LibreOffice could not save the file.' : 'LibreOffice could not open the file.' })
        }
        if (data.type === 'saved') {
          try {
            const bytes = globalThis.FS.readFile(filePath)
            const file = bytes.slice().buffer
            send('editor-saved', { bytes: file, editVersion: data.editVersion }, [file])
          } catch {
            send('editor-error', { message: 'The editor could not read the saved file.' })
          }
        }
      }
    } catch {
      send('editor-error', { message: 'LibreOffice could not start in this tab.' })
    }
  }
  document.body.append(runtime)
}
