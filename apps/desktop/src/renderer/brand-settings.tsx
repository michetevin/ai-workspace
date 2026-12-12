import { useState } from 'react'
import { neutralBrand } from '../../../../packages/branding/manifest.ts'
import type { Workspace } from '../../../../packages/domain/contracts.ts'

async function readLogo(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5_000_000) throw new Error('Choose a PNG, JPEG or WebP image under 5 MB.')
  const bitmap = await createImageBitmap(file, { resizeWidth: 96, resizeQuality: 'high' })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d')!
  const scale = Math.min(96 / bitmap.width, 96 / bitmap.height)
  const width = bitmap.width * scale, height = bitmap.height * scale
  ctx.drawImage(bitmap, (96 - width) / 2, (96 - height) / 2, width, height)
  bitmap.close()
  const pixels = ctx.getImageData(0, 0, 96, 96).data
  const colors = new Map<string, number>()
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i+3] < 180) continue
    const rgb = Array.from(pixels.slice(i, i+3), c => Math.min(255, Math.round(c / 24) * 24))
    if (Math.min(...rgb) > 228) continue
    const hex = '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('')
    colors.set(hex, (colors.get(hex) ?? 0) + 1)
  }
  const ranked = [...colors.keys()].sort((a,b) => colors.get(b)! - colors.get(a)!)
  const primary = ranked[0] ?? neutralBrand.primary
  const channels = (hex: string) => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16))
  const base = channels(primary)
  const secondary = ranked.find(c => channels(c).reduce((sum,v,i) => sum + (v-base[i])**2, 0) > 6400)
    ?? '#' + base.map(v => Math.round(v > 100 ? v * .55 : v + 65).toString(16).padStart(2,'0')).join('')
  return { logo: canvas.toDataURL('image/png'), primary, secondary }
}

export function BrandSettings({ data, onChange }: { data: Workspace; onChange: (data: Workspace) => void }) {
  const [brand, setBrand] = useState(data.organization!.branding)
  const [status, message] = useState('')
  const [busy, setBusy] = useState(false)
  return <section className="tool-page"><form className="panel" onSubmit={async event => {
    event.preventDefault()
    setBusy(true)
    try { onChange(await window.workspace.setBranding(brand)); message('Branding saved on this PC.') }
    catch (e) { message(String(e)) } finally { setBusy(false) }
  }}>
    <h2>Workspace branding</h2><p>Personalize this installation. Your logo and colors stay on this PC.</p>
    <div className="brand-sample" style={{borderColor:brand.primary,color:brand.secondary}}><img src={brand.logo ?? '/workspace-icon.png'} width="48" height="48" alt="Workspace logo preview"/><strong>{data.organization!.name}</strong></div>
    <label>Choose a logo<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={async e=>{
      const file=e.target.files?.[0]; if (!file) return
      setBusy(true)
      try { const next = await readLogo(file); setBrand(current => ({...current,...next})); message('Colors sampled from your logo. Adjust them below or save.') }
      catch (err) { message(String(err)) } finally { setBusy(false) }
    }}/></label>
    <div className="form-grid">{(['primary','secondary','accent'] as const).map(key=><label className="capitalize" key={key}>{key} color<input type="color" value={brand[key]} onChange={e=>setBrand({...brand,[key]:e.target.value})}/></label>)}
    <label>Appearance<select value={brand.theme} onChange={e=>setBrand({...brand,theme:e.target.value as typeof brand.theme})}><option value="light">Light</option><option value="dark">Dark</option></select></label>
    <label>Typeface<select value={brand.typography} onChange={e=>setBrand({...brand,typography:e.target.value as typeof brand.typography})}>{['Segoe UI','Arial','Georgia'].map(v=><option key={v}>{v}</option>)}</select></label></div>
    <div className="actions"><button disabled={busy}>Save branding</button><button type="button" className="secondary" onClick={()=>{setBrand(neutralBrand);message('Default branding selected. Save to apply.')}}>Use defaults</button></div>
    <p role="status">{status}</p>
  </form></section>
}
