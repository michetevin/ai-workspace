import { app, BrowserWindow, dialog, ipcMain, session, WebContentsView, type WebContents } from 'electron'
import { join } from 'node:path'

const home = 'workspace://desktop/index.html'
const internal = (url: string) => url.split('?')[0] === home
function web(url: string) {
  try {
    const u = new URL(url)
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password
  } catch { return false }
}
type Tab = { view: WebContentsView; page: WebContents; site: boolean; url: string; error: boolean }

export function setupTabs(owner: BrowserWindow, editor: string) {
  const shell = owner.webContents
  const partition = 'persist:workspace-sites'
  const sites = session.fromPartition(partition)
  sites.setPermissionRequestHandler((_c, _p, done) => done(false))
  sites.setPermissionCheckHandler(() => false)
  sites.setDisplayMediaRequestHandler((_r, done) => done(null))
  const tabs: Tab[] = []
  let active: Tab | undefined
  let closing = false
  function paint() {
    if (owner.isDestroyed() || !active) return
    const [width,height] = owner.getContentSize()
    const y = active.site ? 88 : 42
    active.view.setBounds({ x:0, y, width, height:Math.max(0,height-y) })
    shell.send('tabs:state', {
      items:tabs.map(t=>({id:t.page.id,site:t.site,title:t.page.getTitle().slice(0,120) || (t.site?'Web':'Home')})),
      id:active.page.id, url:active.site ? active.url : '', error:active.error,
      back:active.page.navigationHistory.canGoBack(), forward:active.page.navigationHistory.canGoForward()
    })
  }
  function select(tab: Tab) {
    if (active !== tab) {
      if (active) owner.contentView.removeChildView(active.view)
      active = tab
      owner.contentView.addChildView(tab.view)
    }
    paint()
    tab.page.focus()
  }
  function close(tab: Tab) {
    tab.page.close({waitForBeforeUnload:true})
  }
  function keys(c: WebContents) {
    c.on('before-input-event',(event,input)=>{
      if (input.type !== 'keyDown' || !(input.control || input.meta)) return
      const key = input.key.toLowerCase()
      if (key === 't') open(home, true)
      else if (key === 'w' && active) close(active)
      else if (key === 'tab' && active) select(tabs[(tabs.indexOf(active)+(input.shift?-1:1)+tabs.length)%tabs.length])
      else if (key === 'l' && active) {
        if (active.site) { shell.focus(); shell.send('tabs:focus') }
        else active.page.send('workspace:focus')
      } else return
      event.preventDefault()
    })
  }
  function load(tab: Tab, url: string) {
    tab.error = false
    tab.url = url
    void tab.page.loadURL(url).catch(e=>{
      if (!tab.page.isDestroyed() && tab.url===url && e.code!=='ERR_ABORTED') { tab.error=true; paint() }
    })
  }
  function open(url: string, fresh=false) {
    if (!internal(url) && !web(url)) return
    const existing = !fresh && tabs.find(t=>!t.site && t.url===url)
    if (existing) { select(existing); return }
    const site = !internal(url)
    const view = new WebContentsView({webPreferences:{
      sandbox:true, contextIsolation:true, nodeIntegration:false, webSecurity:true, devTools:!app.isPackaged,
      ...(site ? {partition} : {preload:join(__dirname,'preload.cjs'), additionalArguments:['--workspace-editor='+editor]})
    }})
    const page = view.webContents
    const tab = { view, page, site, url, error:false }
    tabs.push(tab)
    keys(page)
    page.setWindowOpenHandler(({url})=>{
      if (web(url) || (!site && internal(url))) open(url)
      return {action:'deny'}
    })
    const guard=(e: Electron.Event, url:string)=>{ if (!(site ? web(url) : internal(url))) e.preventDefault() }
    page.on('will-navigate',guard)
    page.on('will-redirect',guard)
    page.on('will-attach-webview',e=>e.preventDefault())
    page.on('will-prevent-unload',e=>{
      const quitting=closing
      if (dialog.showMessageBoxSync(owner,{type:'warning',buttons:['Keep editing','Discard changes'],
        cancelId:0,defaultId:0,message:'This tab has unsaved changes.'})===1) e.preventDefault()
      else if (quitting) closing=false
    })
    page.on('did-navigate',(_e,url)=>{tab.url=url;paint()})
    page.on('did-navigate-in-page',(_e,url,main)=>{if(main){tab.url=url;paint()}})
    page.on('page-title-updated',paint)
    page.on('did-stop-loading',paint)
    page.once('destroyed',()=>{
      const i=tabs.indexOf(tab)
      tabs.splice(i,1)
      if (owner.isDestroyed()) return
      if (active===tab) {
        owner.contentView.removeChildView(tab.view)
        active=undefined
        if (tabs.length) select(tabs[Math.min(i,tabs.length-1)])
      }
      if (!tabs.length) owner.close()
      else if (closing) close(tabs[tabs.length-1])
      else paint()
    })
    select(tab)
    load(tab,url)
  }
  owner.on('resize',paint)
  owner.on('close',e=>{
    if (!tabs.length) return
    e.preventDefault()
    closing=true
    close(tabs[tabs.length-1])
  })
  keys(shell)
  ipcMain.on('tabs:command',(e,op,value)=>{
    if (e.sender!==shell || e.senderFrame!==shell.mainFrame) return
    const tab=tabs.find(t=>t.page.id===value)
    if (op==='new') open(home,true)
    if (op==='select' && tab) select(tab)
    if (op==='close' && tab) close(tab)
    if (op==='home') open(home)
    if (!active?.site) return
    if (op==='back') active.page.navigationHistory.goBack()
    if (op==='forward') active.page.navigationHistory.goForward()
    if (op==='reload') load(active,active.url)
    if (op==='navigate' && typeof value==='string' && web(value)) load(active,value)
  })
  shell.on('did-finish-load',()=>tabs.length?paint():open(home))
  return (c:WebContents)=>tabs.some(t=>!t.site && t.page===c)
}

