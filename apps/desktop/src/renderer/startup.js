chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== 'install') return
  const url = chrome.runtime.getURL('index.html')
  void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
    if (tab?.id === undefined) return chrome.tabs.create({ url })
    return chrome.tabs.update(tab.id, { url })
  }).catch(console.error)
})
