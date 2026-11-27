'use strict'

// Uses the ZetaJS UNO worker pattern from allotropia's MIT-licensed web-office example.
Module.zetajs.then(zetajs => {
  const css = zetajs.uno.com.sun.star
  const desktop = css.frame.Desktop.create(zetajs.getUnoComponentContext())
  const port = zetajs.mainPort
  let model
  let modifyListener
  let documentListener
  let storing = false
  let editVersion = 0
  const saved = () => port.postMessage({ type: 'saved', editVersion })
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
        port.postMessage({ type: 'ready' })
      } catch (error) {
        console.error(error)
        port.postMessage({ type: 'open-error' })
      }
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
