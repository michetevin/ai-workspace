import { useEffect, useRef, useState } from 'react'
import { activityFileLimit, type Activity, type Project } from '../../../../packages/domain/contracts.ts'

function encode(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

export function ActivityDocument({ activity, project }: { activity: Activity; project: Project }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const revision = useRef('')
  const modified = useRef(0)
  const saved = useRef(0)
  const waitingForEditor = useRef(false)
  const writing = useRef(false)
  const queuedSave = useRef<{ bytes: ArrayBuffer; editVersion: number } | null>(null)
  const opening = useRef(false)
  const [editor, setEditor] = useState<URL>()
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
    return () => { live = false; removeEventListener('beforeunload', beforeClose) }
  }, [])

  function save() {
    if (!ready || !editor || waitingForEditor.current || writing.current) return
    waitingForEditor.current = true
    setSaving(true)
    setError('')
    frame.current?.contentWindow?.postMessage({ type: 'save-file' }, editor.origin)
  }

  useEffect(() => {
    if (!editor) return
    let live = true
    const timer = !ready ? setTimeout(() => {
      setError(current => current || 'The browser editor is taking too long to start. Reopen the activity to retry.')
    }, 90_000) : undefined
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
          case 'editor-modified':
            if (!Number.isSafeInteger(data.editVersion)) break
            modified.current = data.editVersion
            setMessage('Unsaved changes')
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
    <header className="document-toolbar">
      <div className="document-heading">
        <span>{project.title}</span>
        <h1>{activity.title}</h1>
      </div>
      <div className="document-controls">
        <span role="status">{saving ? 'Saving…' : error ? '' : message}</span>
        <button type="button" disabled={!ready || saving} onClick={save}>Save</button>
      </div>
    </header>
    {error && <div className="document-error">
      <p role="alert">{error}</p>
      {!ready && <button className="secondary" onClick={() => void window.workspace.openProjectFolder(project.id).catch(fail)}>Open project folder</button>}
    </div>}
    {editor && <iframe ref={frame} src={editor.href} allow="cross-origin-isolated" title={activity.title + ' editor'} />}
  </main>
}
