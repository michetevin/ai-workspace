const api = window.tabControls
const bar = document.querySelector('nav'), form = document.querySelector('form'), input = form.querySelector('input')
let previous, current
for (const b of document.querySelectorAll('button')) b.onclick = () => api.send(b.id)
api.state(state => {
  const was = bar.scrollLeft
  bar.replaceChildren()
  for (const item of state.items) {
    const node = document.createElement('div')
    node.className = 'tab'
    node.setAttribute('aria-current',String(item.id === state.id))
    const select = document.createElement('button'), close = document.createElement('button')
    select.onclick = () => api.send('select',item.id)
    close.onclick = () => api.send('close',item.id)
    node.onauxclick = e => { if(e.button===1) api.send('close',item.id) }
    close.textContent = '×'
    close.setAttribute('aria-label','Close '+item.title)
    const label = document.createElement('span')
    label.textContent = select.title = item.title
    if (!item.site) { const img = new Image(17,17); img.src='/workspace-icon.png'; img.alt=''; select.append(img) }
    else select.append('◎')
    select.append(label)
    node.append(select,close)
    bar.append(node)
  }
  bar.scrollLeft = was
  if (state.id !== previous) bar.querySelector('[aria-current=true]')?.scrollIntoView({inline:'nearest'})
  form.hidden = !state.url
  if (state.id!==previous || current!==state.url || document.activeElement!==input) input.value=state.url
  previous=state.id
  current=state.url
  form.querySelector('#back').disabled=!state.back
  form.querySelector('#forward').disabled=!state.forward
  form.querySelector('small').textContent=state.error?'Page unavailable':''
})
api.focus(()=>{input.focus();input.select()})
input.onblur=()=>{input.value=current}
form.onsubmit=e=>{
  e.preventDefault()
  const v=input.value.trim()
  if (!v) return
  const url=/^https?:\/\//i.test(v)?v:/^[\w.-]+\.[\w.-]+(:\d+)?(\/\S*)?$/.test(v)?'https://'+v:'https://www.google.com/search?q='+encodeURIComponent(v)
  api.send('navigate',url)
  input.blur()
}
