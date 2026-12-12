import { useEffect, useRef, useState } from 'react'
import { activityFileLimit, type Activity, type Project, type Workspace } from '../../../../packages/domain/contracts.ts'

import { CommandBar, fileLabels, workspaceUrl } from './navigation.tsx'

const commonCommands = [['Undo', '↶', 'Undo'], ['Redo', '↷', 'Redo'], ['Bold', 'B', 'Bold'], ['Italic', 'I', 'Italic'], ['Underline', 'U', 'Underline']]
const editorCommands = {
  document: [['DefaultBullet', '• List', 'Bulleted list'], ['LeftPara', '≡', 'Align left']],
  spreadsheet: [['AutoSum', 'Σ', 'Sum'], ['NumberFormatPercent', '%', 'Percentage format']],
  presentation: [['InsertPage', '＋ Slide', 'New slide'], ['DuplicatePage', 'Duplicate', 'Duplicate slide']],
}

function encode(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

export function ActivityDocument({ activity, project, data }: { activity: Activity; project: Project; data: Workspace }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const revision = useRef('')
  const modified = useRef(0)
  const saved = useRef(0)
  const waitingForEditor = useRef(false)
  const writing = useRef(false)
  const queuedSave = useRef<{ bytes: ArrayBuffer; editVersion: number } | null>(null)
  const opening = useRef(false)
  const [editor, setEditor] = useState<URL>()
  const auto = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const started = useRef(0)
  const folder = data.activities.find(a => a.id === activity.parentActivityId)
  const [fullTools, setFullTools] = useState(false)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('Opening LibreOffice…')
  const [error, setError] = useState('')
  const target = { projectId: project.id, id: activity.id }
  const fail = (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure))

  useEffect(() => {
    document.title = activity.title
    return () => { document.title = 'AI Workspace' }
  }, [activity.title])

  useEffect(() => {
    let live = true
    void (window.workspaceEditor ?? Promise.resolve(null)).then(url => {
      if (!live) return
      if (url) {
        const source = new URL(url)
        source.hash = encodeURIComponent(location.origin)
        setEditor(source)
      } else setError('Browser editing needs the LibreOffice web runtime. Your file is in the project folder.')
    }).catch(fail)
    const beforeClose = (event: BeforeUnloadEvent) => {
      if (modified.current !== saved.current || waitingForEditor.current || writing.current) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    addEventListener('beforeunload', beforeClose)
    return () => { clearTimeout(auto.current); live = false; removeEventListener('beforeunload', beforeClose) }
  }, [])

  function postTool(type: 'command'|'layout', value: string|boolean) {
    if (editor && ready) frame.current?.contentWindow?.postMessage({ type, value }, editor.origin)
  }

  function save() {
    if (!ready || !editor || waitingForEditor.current || writing.current) return
    clearTimeout(auto.current)
    started.current=0
    waitingForEditor.current = true
    setSaving(true)
    setError('')
    frame.current?.contentWindow?.postMessage({ type: 'save-file' }, editor.origin)
  }

  useEffect(() => {
    if (!editor) return
    let live = true
    const timer = !ready ? setTimeout(() => {
      setError(current => current || 'The editor is taking longer than expected. You can retry opening this file.')
    }, 90_000) : undefined
    function schedule() {
      clearTimeout(auto.current)
      started.current ||= Date.now()
      auto.current = setTimeout(()=>{
        if(!live || modified.current===saved.current) return
        if(waitingForEditor.current || writing.current) {auto.current=setTimeout(schedule,250);return}
        save()
      },Math.min(1200,Math.max(0,5000-(Date.now()-started.current))))
    }
    async function onMessage(event: MessageEvent) {
      if (!editor || event.origin !== editor.origin || event.source !== frame.current?.contentWindow) return
      try {
        const data = event.data
        switch (data?.type) {
          case 'editor-booted': {
            if (opening.current) break
            opening.current = true
            const file = await window.workspace.readActivityFile(target)
            if (!live) return
            revision.current = file.revision
            const bytes = Uint8Array.from(atob(file.content), value => value.charCodeAt(0)).buffer
            frame.current?.contentWindow?.postMessage({ type: 'open-file', name: file.name, bytes }, editor.origin, [bytes])
            break
          }
          case 'editor-ready':
            setReady(true)
            setError('')
            setMessage('Saved locally')
            break
          case 'workspace-search':
            window.dispatchEvent(new Event('workspace-focus'))
            break
          case 'editor-layout':
            setFullTools(data.full === true)
            break
          case 'editor-modified':
            if (!Number.isSafeInteger(data.editVersion)) break
            modified.current = data.editVersion
            setMessage('Editing…')
            schedule()
            break
          case 'save-request':
            save()
            break
          case 'editor-saved': {
            if (!(data.bytes instanceof ArrayBuffer) || data.bytes.byteLength > activityFileLimit || !Number.isSafeInteger(data.editVersion)) {
              throw new Error('The saved file exceeds the 20 MB limit.')
            }
            waitingForEditor.current = false
            queuedSave.current = { bytes: data.bytes, editVersion: data.editVersion }
            if (writing.current) break
            writing.current = true
            setError('')
            setSaving(true)
            try {
              while (live && queuedSave.current) {
                const next = queuedSave.current
                queuedSave.current = null
                const result = await window.workspace.writeActivityFile({
                  ...target, revision: revision.current, content: encode(new Uint8Array(next.bytes)),
                })
                revision.current = result.revision
                saved.current = next.editVersion
              }
              if (live) setMessage(modified.current === saved.current ? 'Saved locally' : 'Unsaved changes')
            } finally {
              queuedSave.current = null
              writing.current = false
              if (live) setSaving(false)
            }
            break
          }
          case 'editor-error':
            throw new Error(typeof data.message === 'string' ? data.message : 'The editor could not complete the operation.')
        }
      } catch (failure) {
        if (!live) return
        fail(failure)
        waitingForEditor.current = false
        setSaving(false)
      }
    }
    addEventListener('message', onMessage)
    return () => { live = false; clearTimeout(timer); removeEventListener('message', onMessage) }
  }, [editor, ready, project.id, activity.id])

  return <main className="document-workspace">
    <div className="editor-command"><CommandBar data={data} project={project} folder={folder} file={activity}/></div>
    <div className="format-bar" role="toolbar" aria-label="Editor tools">
      <strong>{fileLabels[activity.file!.kind]}</strong>
      {!fullTools && [...commonCommands,...editorCommands[activity.file!.kind]].map(([command,symbol,label])=>
        <button key={command} className={'tool-'+command} type="button" aria-label={label} title={label} disabled={!ready}
          onMouseDown={e=>e.preventDefault()} onClick={()=>postTool('command',command)}>{symbol}</button>)}
      <span className="save-state" role="status">{saving ? 'Saving…' : error ? 'Save unavailable' : message}</span>
      <button type="button" className="advanced-toggle" disabled={!ready} aria-pressed={fullTools}
        onClick={()=>postTool('layout',!fullTools)}>{fullTools?'Compact tools':'All tools'}</button>
    </div>
    {error && <div className="document-error">
      <p role="alert">{error}</p>
      {ready && <button type="button" disabled={saving} onClick={save}>Retry save</button>}
      {!ready && <button className="secondary" onClick={() => location.reload()}>Retry editor</button>}
      {!ready && <button className="secondary" onClick={() => void window.workspace.openProjectFolder(project.id).catch(fail)}>Open project folder</button>}
    </div>}
    {editor && <iframe ref={frame} src={editor.href} allow="cross-origin-isolated" title={activity.title + ' editor'} />}
  </main>
}
