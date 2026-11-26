import { officeSession, type OfficeSession } from '../../../../packages/sync/contract.ts'

declare const chrome: {
  storage: { session: { get(id: string): Promise<Record<string, OfficeSession>>; remove(id: string): Promise<void> } }
}

async function openEditor() {
  const id = new URLSearchParams(location.search).get('session')
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('The editor session could not be opened.')
  history.replaceState(null, '', '/office.html')
  const value = (await chrome.storage.session.get(id))[id]
  await chrome.storage.session.remove(id)
  const { action, token, expires } = officeSession.parse(value)
  if (Date.now() >= expires) throw new Error('Reopen the document from your project.')
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = action
  for (const [name, value] of Object.entries({ access_token: token, access_token_ttl: String(expires) })) {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = value
    form.append(input)
  }
  document.body.append(form)
  form.submit()
}

void openEditor().catch(() => {
  document.getElementById('status')!.textContent = 'The editor session could not be opened. Reopen the document from your project.'
})
