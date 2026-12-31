'use client'
import { useState, useEffect } from 'react'
import QRCode from 'qrcode'
import { Printer, RotateCw, ExternalLink, Download, QrCode } from 'lucide-react'
import { salon, socials, tableURL, canManage } from '@/lib/salon.mjs'
import { useAuth } from '@/contexts/AuthContext'

async function renderCode(table, restaurant) {
  const url = tableURL(location.origin, restaurant.id, table.token)
  const canvas = await QRCode.toCanvas(url, { width: 720, margin: 4, errorCorrectionLevel: 'M' })
  const sheet = document.createElement('canvas')
  sheet.width = 800
  sheet.height = 1060
  const ctx = sheet.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 800, 1060)
  ctx.fillStyle = '#152b32'
  ctx.textAlign = 'center'
  ctx.font = '600 42px sans-serif'
  ctx.fillText(restaurant.nombre, 400, 80, 720)
  ctx.drawImage(canvas, 40, 110)
  ctx.font = 'bold 70px sans-serif'
  ctx.fillText('Mesa ' + table.mesa, 400, 899, 710)
  ctx.font = '34px sans-serif'
  ctx.fillText('Escaneá para ver la carta', 400, 970)
  ctx.font = '30px sans-serif'
  ctx.fillText('Hacé tu pedido o llamá al mesero', 400, 1012)
  return { ...table, url, png: sheet.toDataURL('image/png') }
}
export default function MesasQR() {
  const { user, restaurant } = useAuth()
  const [from, setFrom] = useState('1'),
    [to, setTo] = useState('10'),
    [custom, setCustom] = useState('')
  const [links, setLinks] = useState({ maps: '', instagram: '', facebook: '' })
  const [tables, setTables] = useState([]),
    [selected, setSelected] = useState([])
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('')
  const local = restaurant?.id
  async function update(action, payload = {}) {
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const data = await salon(action, { local, ...payload })
      if (action === 'config' || action === 'links') setLinks(data.links)
      const rows = data.tables.sort((a, b) => a.mesa.localeCompare(b.mesa, 'es', { numeric: true }))
      const cards = []
      for (const row of rows) cards.push(await renderCode(row, restaurant))
      setTables(cards)
      setSelected(
        cards
          .filter(
            (t) => !payload.labels || payload.labels.map((x) => x.trim().toUpperCase()).includes(t.mesa),
          )
          .map((t) => t.id),
      )
      if (action !== 'config')
        setMessage(
          action === 'links'
            ? 'Redes guardadas.'
            : action === 'rotate'
              ? 'QR renovado. Reemplazá la tarjeta impresa.'
              : 'Tarjetas listas. Los códigos anteriores se conservan.',
        )
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (local && canManage(user)) update('config')
  }, [local, user?.id])
  if (!local || !canManage(user))
    return <p className="p-4">Esta sección requiere acceso de administración del menú.</p>
  const generate = () => {
    if (custom.trim()) return update('generate', { labels: custom.split(',').filter((x) => x.trim()) })
    const a = Number(from),
      b = Number(to)
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a || b > 9999 || b - a >= 100)
      return setError('Elegí un rango de 1 a 100 mesas por lote.')
    update('generate', { labels: Array.from({ length: b - a + 1 }, (_, i) => String(a + i)) })
  }
  function print(list) {
    const p = window.open('', '_blank')
    if (!p) {
      setError('Permití las ventanas emergentes para imprimir.')
      return
    }
    p.opener = null
    p.document.title = 'QR de mesas · ' + restaurant.nombre
    const css = p.document.createElement('style')
    css.textContent =
      '@page{size:A4 portrait;margin:10mm}body{margin:0;font-family:sans-serif}section{display:grid;grid-template-columns:repeat(2,90mm);gap:4mm;break-after:page}section:last-child{break-after:auto}img{display:block;width:89mm;border:.25mm dashed #aaa;break-inside:avoid}'
    p.document.head.append(css)
    let sheet
    const imgs = list.map((t, i) => {
      if (i % 4 === 0) {
        sheet = p.document.createElement('section')
        p.document.body.append(sheet)
      }
      const image = p.document.createElement('img')
      image.alt = 'Mesa ' + t.mesa
      image.src = t.png
      sheet.append(image)
      return image
    })
    Promise.all(imgs.map((i) => i.decode()))
      .then(() => {
        p.focus()
        p.print()
      })
      .catch(() => setError('No se pudo preparar la impresión.'))
  }
  return (
    <div className="space-y-5 pb-10 text-gray-900">
      <section className="bg-white border rounded-2xl p-5 space-y-4">
        <h2 className="font-semibold text-xl flex items-center gap-2">
          <QrCode className="text-orange-600" /> QR por mesa
        </h2>
        <p className="text-sm text-slate-600">
          Cada código abre la carta del local con la mesa asignada. Volver a generar un número conserva su
          QR.
        </p>
        <div className="flex gap-3 flex-wrap items-end">
          {[
            [from, setFrom, 'Desde'],
            [to, setTo, 'Hasta'],
          ].map(([v, set, name]) => (
            <label key={name} className="text-sm">
              {name}
              <input
                disabled={!!custom.trim()}
                type="number"
                min="1"
                max="9999"
                className="mt-1 block w-20 rounded-lg border p-2.5"
                value={v}
                onChange={(e) => set(e.target.value)}
              />
            </label>
          ))}
          <label className="text-sm flex-1 min-w-[170px]">
            O nombres separados por coma
            <input
              className="mt-1 w-full block border rounded-lg p-2.5"
              placeholder="Terraza 1, Barra 2"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
            />
          </label>
          <button
            disabled={busy}
            onClick={generate}
            className="rounded-lg bg-orange-600 text-white px-4 py-2.5 font-medium disabled:opacity-50"
          >
            {busy ? 'Preparando…' : 'Generar QR'}
          </button>
        </div>
      </section>
      <details className="bg-white border p-5 rounded-2xl">
        <summary className="cursor-pointer font-semibold">Reseñas y redes al finalizar la visita</summary>
        <div className="grid md:grid-cols-3 gap-3 my-4">
          {Object.entries({
            maps: 'Google Maps · escribir reseña',
            instagram: 'Instagram del local',
            facebook: 'Facebook del local',
          }).map(([k, title]) => (
            <label key={k} className="text-sm">
              {title}
              <input
                type="url"
                value={links[k] || ''}
                onChange={(e) => setLinks({ ...links, [k]: e.target.value })}
                className="w-full rounded-lg border mt-1 p-2"
                placeholder="https://…"
              />
            </label>
          ))}
        </div>
        <p className="text-sm mb-3 text-slate-600">
          Pegá el enlace directo para reseñas de tu ficha de Google. Los campos vacíos quedan ocultos.
        </p>
        <button
          disabled={busy}
          onClick={() => {
            try {
              update('links', { links: socials(links) })
            } catch (e) {
              setError(e.message)
            }
          }}
          className="rounded-lg bg-slate-800 text-white px-4 py-2"
        >
          Guardar redes
        </button>
      </details>
      {error && (
        <div role="alert" className="bg-red-50 text-red-800 p-3 rounded-lg">
          {error}
        </div>
      )}
      {message && (
        <p role="status" className="text-green-800">
          {message}
        </p>
      )}
      {tables.length > 0 && (
        <>
          <div className="flex flex-wrap gap-3 justify-between items-center">
            <label className="text-sm flex gap-2 items-center">
              <input
                type="checkbox"
                checked={selected.length === tables.length}
                onChange={(e) => setSelected(e.target.checked ? tables.map((t) => t.id) : [])}
              />
              Todas las mesas ({tables.length})
            </label>
            <button
              disabled={!selected.length || busy}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-800 text-white px-4 py-2.5 disabled:opacity-40"
              onClick={() => print(tables.filter((t) => selected.includes(t.id)))}
            >
              <Printer size={17} /> Imprimir selección ({selected.length})
            </button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {tables.map((t) => (
              <div key={t.id} className="border bg-white rounded-xl p-3">
                <label className="flex items-center text-sm font-semibold gap-2">
                  <input
                    type="checkbox"
                    checked={selected.includes(t.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked ? [...selected, t.id] : selected.filter((x) => x !== t.id),
                      )
                    }
                  />
                  Mesa {t.mesa}
                </label>
                <img src={t.png} alt={'QR de la mesa ' + t.mesa} className="mx-auto w-full max-w-[210px]" />
                <div className="flex justify-around border-t pt-2 text-slate-700">
                  <a
                    href={t.url}
                    target="_blank"
                    rel="noreferrer"
                    className="p-2"
                    aria-label={'Abrir mesa ' + t.mesa}
                    title="Abrir carta"
                  >
                    <ExternalLink size={18} />
                  </a>
                  <a
                    download={'QR-Mesa-' + t.mesa + '.png'}
                    href={t.png}
                    className="p-2"
                    aria-label={'Descargar mesa ' + t.mesa}
                    title="Descargar"
                  >
                    <Download size={18} />
                  </a>
                  <button
                    className="p-2"
                    onClick={() => print([t])}
                    title="Imprimir"
                    aria-label={'Imprimir mesa ' + t.mesa}
                  >
                    <Printer size={18} />
                  </button>
                  <button
                    className="p-2"
                    disabled={busy}
                    onClick={() => {
                      if (
                        confirm(
                          '¿Renovar el QR de la mesa ' +
                            t.mesa +
                            '? El código impreso dejará de funcionar.',
                        )
                      )
                        update('rotate', { id: t.id })
                    }}
                    title="Renovar QR"
                    aria-label={'Renovar mesa ' + t.mesa}
                  >
                    <RotateCw size={18} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
