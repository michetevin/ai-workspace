'use strict'

// Uses the ZetaJS UNO worker pattern from allotropia's MIT-licensed web-office example.
Module.zetajs.then(zetajs => {
  const css = zetajs.uno.com.sun.star
  const desktop = css.frame.Desktop.create(zetajs.getUnoComponentContext())
  const port = zetajs.mainPort
  const commands = new Set(['Undo', 'Redo', 'Bold', 'Italic', 'Underline', 'DefaultBullet', 'LeftPara',
    'AutoSum', 'NumberFormatPercent', 'InsertPage', 'DuplicatePage'])
  const dispatch = css.frame.DispatchHelper.create(zetajs.getUnoComponentContext())
  let model
  let modifyListener
  let documentListener
  let storing = false
  let editVersion = 0
  const saved = () => port.postMessage({ type: 'saved', editVersion })
  function layout(full) {
    const frame = model.getCurrentController().getFrame()
    frame.LayoutManager.setVisible(full)
    port.postMessage({ type: 'layout', full })
  }
  function surface() {
    if(model.supportsService('com.sun.star.text.TextDocument')) {
      const text=model.getText().getString()
      if(text.length>100000)throw Error('Live writing supports up to 100,000 characters.')
      return {kind:'document',text}
    }
    if(!model.supportsService('com.sun.star.sheet.SpreadsheetDocument')) throw Error('Live editing is available in Writer and Spreadsheet.')
    const sheets=model.getSheets()
    if(sheets.getCount()!==1)throw Error('Live cell editing supports one sheet. File version sync supports the whole workbook.')
    const sheet=sheets.getByIndex(0),cursor=sheet.createCursor()
    cursor.gotoEndOfUsedArea(true)
    const area=cursor.getRangeAddress()
    if((area.EndColumn+1)*(area.EndRow+1)>3000)throw Error('Live editing supports up to 3,000 cells in the used range.')
    const cells={}
    const formulas=sheet.getCellRangeByPosition(0,0,area.EndColumn,area.EndRow).getFormulaArray()
    formulas.forEach((row,y)=>row.forEach((value,x)=>{if(value)cells[x+','+y]=value}))
    return {kind:'spreadsheet',cells}
  }
  function applySurface(old,next) {
    if(old.kind!==next.kind)throw Error('Unsupported live edit.')
    if(old.kind==='document'){
      let left=0,right=0
      const a=Array.from(old.text),b=Array.from(next.text)
      while(left<a.length && left<b.length && a[left]===b[left])left++
      while(right<a.length-left && right<b.length-left && a[a.length-right-1]===b[b.length-right-1])right++
      if(left===a.length && left===b.length)return
      const cursor=model.getText().createTextCursor()
      cursor.gotoStart(false)
      const advance=(count,select)=>{while(count){const n=Math.min(30000,count);if(!cursor.goRight(n,select))throw Error('Text range changed.');count-=n}}
      advance(left,false);advance(a.length-left-right,true)
      cursor.setString(b.slice(left,b.length-right).join(''))
    }else{
      const sheet=model.getSheets().getByIndex(0)
      for(const key of new Set([...Object.keys(old.cells),...Object.keys(next.cells)])){
        if(old.cells[key]===next.cells[key])continue
        if(!/^\\d{1,4},\\d{1,4}$/.test(key))throw Error('Invalid cell address.')
        const [x,y]=key.split(',').map(Number)
        sheet.getCellByPosition(x,y).setFormula(next.cells[key]??'')
      }
    }
  }
  port.onmessage = ({ data }) => {
    if (data.type === 'open' && !model) {
      try {
        const macroMode = new css.beans.PropertyValue({
          Name: 'MacroExecutionMode', Value: css.document.MacroExecMode.NEVER_EXECUTE,
        })
        model = desktop.loadComponentFromURL('file://' + data.path, '_default', 0, [macroMode])
        if (!model) throw new Error('LibreOffice could not load the file.')
        model.getCurrentController().getFrame().getContainerWindow().FullScreen = true
        modifyListener = zetajs.unoObject([css.util.XModifyListener], {
          modified() {
            if (!storing && model.isModified()) port.postMessage({ type: 'modified', editVersion: ++editVersion })
          },
          disposing() {},
        })
        model.addModifyListener(modifyListener)
        documentListener = zetajs.unoObject([css.document.XDocumentEventListener], {
          documentEventOccured(event) {
            if (!storing && event.EventName === 'OnSaveDone') saved()
          },
          disposing() {},
        })
        model.addDocumentEventListener(documentListener)
        try { layout(false) } catch { port.postMessage({ type: 'layout', full: true }) }
        port.postMessage({ type: 'ready' })
      } catch (error) {
        console.error(error)
        port.postMessage({ type: 'open-error' })
      }
    }
    if(model && data.type==='live-exchange'){
      try{
        const current=surface()
        const same=(a,b)=>a.kind===b.kind && (a.kind==='document'?a.text===b.text:Object.keys(a.cells).length===Object.keys(b.cells).length && Object.keys(a.cells).every(k=>a.cells[k]===b.cells[k]))
        const applied=!!data.expected && same(current,data.expected)
        if(applied)applySurface(current,data.desired)
        port.postMessage({type:'live-result',request:data.request,applied,surface:applied?data.desired:current})
      }catch(e){port.postMessage({type:'live-result',request:data.request,error:e.message||'Live editing unavailable for this file.'})}
    }
    if (model && (data.type === 'command' || data.type === 'layout')) {
      try {
        if (data.type === 'layout' && typeof data.value === 'boolean') layout(data.value)
        if (data.type === 'command' && commands.has(data.value)) {
          dispatch.executeDispatch(model.getCurrentController().getFrame(), '.uno:' + data.value, '', 0, [])
        }
      } catch { port.postMessage({ type: 'tool-error' }) }
    }
    if (data.type === 'save' && model) {
      storing = true
      try {
        model.store()
        saved()
      } catch (error) {
        console.error(error)
        port.postMessage({ type: 'save-error' })
      } finally { storing = false }
    }
  }
  port.postMessage({ type: 'booted' })
})
