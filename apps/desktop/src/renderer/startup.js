chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== 'install') return
  const url = chrome.runtime.getURL('index.html')
  void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
    if (tab?.id !== undefined && [tab.url, tab.pendingUrl].includes('chrome://newtab/')) return chrome.tabs.update(tab.id, { url })
  }).catch(console.error)
})

chrome.omnibox.onInputEntered.addListener((text, disposition) => {
  const url = new URL(chrome.runtime.getURL('index.html'))
  url.searchParams.set('q', text)
  if (disposition === 'currentTab') void chrome.tabs.update({ url: url.href })
  else void chrome.tabs.create({ url: url.href, active: disposition === 'newForegroundTab' })
})

