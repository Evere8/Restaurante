'use client'
import { useState, useRef, useEffect } from 'react'
import { Check, FileText, ChevronRight } from 'lucide-react'
import { useCurrency } from '@/contexts/CurrencyContext'
import { salon, methods } from '@/lib/salon.mjs'
import { display } from '@/lib/voz.mjs'
import { quote } from '@/lib/accionesVoz.mjs'
import { Dialog, DialogTitle, DialogDescription, DialogContent } from '@/components/ui/dialog'

const primary = 'rounded-lg py-2.5 px-4 bg-orange-700 text-white font-semibold disabled:opacity-50 text-sm'
const secondary = 'rounded-lg py-2 px-3 bg-slate-100 text-slate-800 text-sm font-medium disabled:opacity-50'
const dateTime = (x) =>
  new Date(x).toLocaleString('es-PY', {
    timeZone: 'America/Asuncion',
    dateStyle: 'short',
    timeStyle: 'short',
  })
export function FacturasVoz({ data, local, close }) {
  const { formatCurrency: fmt } = useCurrency()
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [pdf, setPdf] = useState(null)
  const [visible, setVisible] = useState(20)
  const current = useRef(0)
  useEffect(
    () => () => {
      current.current++
    },
    [],
  )
  useEffect(
    () => () => {
      if (pdf) URL.revokeObjectURL(pdf.url)
    },
    [pdf],
  )
  async function prepare(row) {
    const attempt = ++current.current
    setBusy(row.id)
    setError('')
    setPdf(null)
    try {
      const [f, { generarFacturaPDF, calcularTotalesFactura }] = await Promise.all([
        salon('voiceInvoices', { local, query: data.input, order: row.id }),
        import('@/lib/facturaGenerator'),
      ])
      if (current.current !== attempt) return
      const items = f.items.map((i, n) => ({
        codigo: String(n + 1).padStart(3, '0'),
        cantidad: i.cantidad,
        descripcion: i.nombre_item_snapshot || 'Producto',
        precioUnitario: Math.round(i.precio_unitario),
        tipoIva: 'IVA_10',
        valorVenta: Math.round(i.precio_unitario * i.cantidad),
      }))
      const discount = Math.round(items.reduce((n, i) => n + i.valorVenta, 0) - f.total)
      if (discount < 0)
        throw Error('El importe del detalle no coincide con el total. Revisá el cobro original.')
      if (discount)
        items.push({
          codigo: '',
          cantidad: 1,
          descripcion: 'Descuento',
          precioUnitario: -discount,
          tipoIva: 'IVA_10',
          valorVenta: -discount,
        })
      const blob = generarFacturaPDF(
        {
          cliente: { nombre: f.name, ruc: f.ruc || 'X' },
          fecha: f.date,
          condicionVenta: f.condition,
          items,
          ...calcularTotalesFactura(items),
        },
        f.config || undefined,
      )
      setPdf({ ...f, id: row.id, url: URL.createObjectURL(blob) })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }
  return (
    <div className="mt-4 border-t pt-4 text-sm">
      <div className="flex justify-between items-center">
        <h3 className="font-semibold">Facturas y cobros {data.name ? '· ' + data.name : ''}</h3>
        <button onClick={close} className={secondary}>
          Cerrar
        </button>
      </div>
      <p className="text-xs text-slate-600 mb-3">
        {display(data.start)} – {display(data.end)} · {data.results.length}{' '}
        {data.results.length === 1 ? 'pedido cobrado' : 'pedidos cobrados'}
      </p>
      {data.similar && (
        <p className="p-2 text-amber-900 bg-amber-50 rounded-lg mb-2">
          Encontré nombres que suenan parecido. Confirmá el nombre y la fecha antes de abrir la copia.
        </p>
      )}
      {!data.results.length && (
        <p role="status">Sin coincidencias en este período. Revisá el nombre o probá con otro mes.</p>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {data.results.slice(0, visible).map((row) => (
        <div key={row.id} className="border-t py-2">
          <button
            disabled={!!busy}
            onClick={() => prepare(row)}
            className="w-full text-left flex items-center p-2 gap-3 hover:bg-orange-50 rounded-lg"
          >
            <FileText size={18} className="text-orange-700 shrink-0" />
            <span className="min-w-0 flex-1 break-words">
              <b>{row.name}</b>
              <span className="block text-xs text-slate-600">
                {dateTime(row.date)} {row.mesa ? '· Mesa ' + row.mesa : ''} · #{row.id.slice(0, 6)}
              </span>
            </span>
            <span className="text-right font-semibold">
              {busy === row.id ? 'Preparando…' : fmt(row.total)}
            </span>
            <ChevronRight size={16} />
          </button>
          {pdf?.id === row.id && (
            <div className="p-3 bg-slate-50 rounded-lg space-y-2">
              <p className="font-semibold">
                {pdf.name} · {pdf.ruc ? 'RUC ' + pdf.ruc : 'Sin RUC guardado'}
              </p>
              {pdf.items.map((i, n) => (
                <p key={n}>
                  {i.cantidad} × {i.nombre_item_snapshot}
                </p>
              ))}
              <p className="text-xs text-slate-600">
                Copia reconstruida con los datos del cobro y el formato actual. Verificá los datos antes de
                imprimir. Esto no vuelve a cobrar ni emite una factura nueva.
              </p>
              <div className="flex gap-2 flex-wrap">
                <a href={pdf.url} target="_blank" rel="noopener noreferrer" className={primary}>
                  Abrir PDF para imprimir
                </a>
                <a href={pdf.url} download={'copia_' + pdf.id.slice(0, 8) + '.pdf'} className={secondary}>
                  Descargar copia
                </a>
              </div>
            </div>
          )}
        </div>
      ))}
      {visible < data.results.length && (
        <button className={secondary} onClick={() => setVisible(visible + 20)}>
          Ver más comprobantes ({visible} de {data.results.length})
        </button>
      )}
    </div>
  )
}

export function ConfirmarPedidoVoz({ data, local, close, edit, refresh }) {
  const { formatCurrency: fmt } = useCurrency()
  const { menu, promos, draft: d } = data
  const [received, setReceived] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [done, setDone] = useState(null),
    [uncertain, setUncertain] = useState(false)
  const lock = useRef(false)
  const lines = d.lines
  let priced, warning
  try {
    priced = quote(lines, menu, promos)
  } catch (e) {
    warning = e.message
  }
  const invalid =
    warning ||
    (!d.tipo
      ? 'Indicá dónde se entrega el pedido.'
      : d.tipo === 'SALA' && !d.mesa.trim()
        ? 'Falta el número de mesa.'
        : d.tipo !== 'SALA' && !d.name.trim()
          ? 'Falta el nombre del cliente.'
          : '')
  async function submit() {
    if (invalid || lock.current || (d.method && !received)) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const saved = await salon('voiceCreate', {
        local,
        lines,
        expected: priced,
        confirmed: true,
        received,
        key: data.key,
        name: d.name,
        mesa: d.mesa,
        tipo: d.tipo,
        estado: d.estado,
        method: d.method,
        note: d.note || '',
      })
      setDone(saved)
      setUncertain(false)
      refresh?.()
    } catch (e) {
      setError(e.message || 'Sin conexión.')
      if (!e.status || e.status >= 500) setUncertain(true)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const dest = d.tipo === 'SALA' ? 'Mesa ' + d.mesa : d.tipo === 'DELIVERY' ? 'Delivery' : 'Para llevar'
  const where = d.estado === 'PREPARANDO' ? 'En preparación' : 'Nuevo'
  const amount = priced && fmt(priced.total)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !uncertain) close()
      }}
    >
      <DialogContent
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          e.currentTarget?.focus?.()
        }}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        className="w-[calc(100%-1.5rem)] sm:max-w-xl max-h-[90dvh] overflow-y-auto p-4 sm:p-6 text-slate-900 rounded-xl gap-3 [&>button:last-child]:hidden"
      >
        <DialogTitle className="text-xl">{done ? 'Pedido registrado' : 'Confirmá el pedido'}</DialogTitle>
        <DialogDescription className="leading-snug">
          {done ? 'Ya aparece en Pedidos.' : 'Revisá el total y el estado antes de enviar.'}
        </DialogDescription>
        {priced && (
          <div className="bg-slate-50 p-4 rounded-xl space-y-2 text-sm break-words">
            <div className="font-semibold text-base">
              {d.name || 'Sin nombre'} · {dest}
            </div>
            <p>
              {where}
              {done ? ' · #' + done.id.slice(0, 8) : ''}
            </p>
            {priced.items.map((p, i) => (
              <div className="flex gap-3 justify-between" key={i}>
                <span>
                  {p.cantidad} × {p.nombre}
                </span>
                <b className="shrink-0">{fmt(p.cantidad * p.precio)}</b>
              </div>
            ))}
            {d.note && <p>Nota · {d.note}</p>}
            <p className="border-t pt-3 font-semibold">
              {d.method
                ? (done ? 'Ya pagado · ' : 'Pago indicado · ') + methods[d.method]
                : 'Pendiente de cobro'}
            </p>
            {done && (
              <div className="pt-2 text-green-800 flex gap-2">
                <Check size={18} />{' '}
                {d.method
                  ? 'Pago marcado. No vuelvas a cobrarlo. Cerrá la venta en Caja al entregar.'
                  : 'Pedido enviado sin pago.'}
              </div>
            )}
          </div>
        )}
        {priced && (
          <div className="flex justify-between items-center">
            <span className="text-slate-600 text-sm">Total con promociones</span>
            <b className="text-xl">{amount}</b>
          </div>
        )}
        {invalid && <p role="alert">{invalid}</p>}
        {d.method && !done && (
          <label className="flex gap-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold">
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0 accent-orange-700"
              checked={received}
              disabled={busy || uncertain}
              onChange={(e) => setReceived(e.target.checked)}
            />
            Confirmo que recibí {amount} · {methods[d.method]}. Solo registrar el pago.
          </label>
        )}
        {error && (
          <p role="alert" className="text-red-700 text-sm">
            {error} {uncertain && 'Reintentá este envío o verificá Pedidos antes de crear otro.'}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {done ? (
            <>
              <a href="/pedidos" className={secondary}>
                Ver pedidos
              </a>
              <button className={primary} onClick={close}>
                Listo
              </button>
            </>
          ) : (
            <>
              <button className={secondary} disabled={busy} onClick={close}>
                {uncertain ? 'Cerrar y revisar' : 'Descartar'}
              </button>
              {!uncertain && (
                <button disabled={busy} className={secondary} onClick={edit}>
                  Editar
                </button>
              )}
              <button
                className={primary}
                disabled={!!invalid || busy || !!(d.method && !received)}
                onClick={submit}
              >
                {busy
                  ? 'Enviando…'
                  : uncertain
                    ? 'Reintentar envío'
                    : d.method
                      ? 'Confirmar pedido y pago'
                      : 'Confirmar pedido'}
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
