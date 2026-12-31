'use client'
import { useState, useRef, useEffect } from 'react'
import { Trash2, Plus, Check, FileText, ChevronRight } from 'lucide-react'
import { useCurrency } from '@/contexts/CurrencyContext'
import { salon, methods } from '@/lib/salon.mjs'
import { display } from '@/lib/voz.mjs'
import { choices, quote } from '@/lib/accionesVoz.mjs'
import { Dialog, DialogTitle, DialogDescription, DialogContent } from '@/components/ui/dialog'

const field =
  'block w-full mt-1 rounded-lg p-2 border border-slate-300 text-base bg-white text-slate-950 min-w-0'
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
        salon('voiceInvoices', { local, order: row.id }),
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
        {display(data.start)} – {display(data.end)} ·{' '}
        {data.more ? 'Últimos 20. Agregá una fecha para acotar la búsqueda.' : 'Solo pedidos cobrados'}
      </p>
      {data.similar && (
        <p className="p-2 text-amber-900 bg-amber-50 rounded-lg mb-2">
          Encontré nombres que suenan parecido. Confirmá el nombre y la fecha antes de abrir la copia.
        </p>
      )}
      {!data.results.length && (
        <p role="status">
          Sin coincidencias. Revisá el nombre o probá con otra fecha de los últimos dos meses.
        </p>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {data.results.map((row) => (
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
    </div>
  )
}

export function PedidoVoz({ data, local, close, refresh }) {
  const { formatCurrency: fmt } = useCurrency()
  const { menu, promos, cash } = data
  const [d, set] = useState(data.draft),
    [check, setCheck] = useState(false),
    [received, setReceived] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [done, setDone] = useState(null),
    [uncertain, setUncertain] = useState(false)
  const lock = useRef(false)
  const update = (patch) => {
    set({ ...d, ...patch })
    setError('')
    setReceived(false)
  }
  const line = (i, patch) => update({ lines: d.lines.map((v, j) => (i === j ? { ...v, ...patch } : v)) })
  const lines = d.lines.map(({ id, cantidad }) => ({ id, cantidad: Number(cantidad) }))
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
    if (invalid || !check || lock.current || (d.method && !received)) return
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
        <DialogTitle className="text-xl">
          {done ? 'Pedido registrado' : check ? 'Confirmá el pedido' : 'Revisá el pedido'}
        </DialogTitle>
        <DialogDescription className="leading-snug">
          {done
            ? 'Ya aparece en Pedidos.'
            : check
              ? 'Revisá el total y el estado antes de enviar.'
              : 'Borrador de voz · Todavía no se envió a cocina.'}
        </DialogDescription>
        {!check ? (
          <div className="space-y-3 text-sm min-w-0">
            <div className="text-xs leading-5 rounded-lg bg-slate-50 px-3 py-2 text-slate-600 break-words">
              «{data.input}»
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <label>
                Nombre del cliente
                <input
                  className={field}
                  value={d.name}
                  maxLength={80}
                  placeholder="Nombre"
                  onChange={(e) => update({ name: e.target.value })}
                />
              </label>
              <label>
                Entrega
                <select
                  aria-label="Entrega"
                  value={d.tipo}
                  onChange={(e) => update({ tipo: e.target.value })}
                  className={field}
                >
                  <option value="">Elegí una opción</option>
                  <option value="SALA">En mesa</option>
                  <option value="PARA_LLEVAR">Para llevar</option>
                  <option value="DELIVERY">Delivery</option>
                </select>
              </label>
              {d.tipo === 'SALA' && (
                <label>
                  Mesa
                  <input
                    className={field}
                    maxLength={32}
                    value={d.mesa}
                    onChange={(e) => update({ mesa: e.target.value })}
                  />
                </label>
              )}
            </div>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">Productos</h3>
              <button
                type="button"
                disabled={d.lines.length >= 25}
                className="text-orange-800 font-semibold p-1.5 flex gap-1"
                onClick={() => update({ lines: [...d.lines, { id: '', term: '', cantidad: 1 }] })}
              >
                <Plus size={16} />
                Agregar
              </button>
            </div>
            {d.lines.map((v, i) => {
              const ranked = choices(v.term, menu)
                .slice(0, 6)
                .map((c) => menu.find((p) => p.id === c.id))
              const options = ranked.concat(menu.filter((p) => !ranked.includes(p)))
              return (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_4rem_2rem] items-end gap-2">
                  <label
                    className={
                      'min-w-0 text-xs ' + (!v.id ? 'text-amber-800 font-semibold' : 'text-slate-600')
                    }
                  >
                    {!v.id ? 'Elegí para «' + (v.term || 'producto') + '»' : v.term || 'Producto'}
                    <select
                      className={field}
                      aria-label={'Producto ' + (i + 1)}
                      value={v.id}
                      onChange={(e) => line(i, { id: e.target.value })}
                    >
                      <option value="">Elegí el producto</option>
                      {options.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nombre} · {fmt(p.precio_base)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-slate-600">
                    Cant.
                    <input
                      aria-label={'Cantidad ' + (i + 1)}
                      type="number"
                      min="1"
                      max="99"
                      inputMode="numeric"
                      className={field}
                      value={v.cantidad}
                      onChange={(e) => line(i, { cantidad: e.target.value })}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={'Quitar producto ' + (i + 1)}
                    onClick={() => update({ lines: d.lines.filter((_, j) => j !== i) })}
                    className="text-red-700 h-11 flex items-center justify-center"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )
            })}
            <label className="block">
              Nota para cocina
              <input
                className={field}
                maxLength={180}
                placeholder="Opcional"
                value={d.note || ''}
                onChange={(e) => update({ note: e.target.value })}
              />
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              <label>
                Estado inicial
                <select
                  className={field}
                  value={d.estado}
                  onChange={(e) => update({ estado: e.target.value })}
                >
                  <option value="NUEVO">Nuevo</option>
                  <option value="PREPARANDO">En preparación</option>
                </select>
              </label>
              {cash && (
                <label>
                  Pago
                  <select
                    className={field}
                    value={d.method}
                    onChange={(e) => update({ method: e.target.value, unclear: false })}
                  >
                    <option value="">Pendiente de cobro</option>
                    {Object.entries(methods).map(([k, v]) => (
                      <option key={k} value={k}>
                        Ya pagó · {v}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {!cash ? (
              <p className="text-sm text-amber-800">
                El pedido quedará pendiente de cobro. Solo caja puede marcar un pago recibido.
              </p>
            ) : (
              d.unclear && (
                <p className="text-sm text-amber-800">
                  No pude confirmar el medio de pago. Revisá el campo Pago.
                </p>
              )
            )}
            {invalid && <p className="text-sm text-amber-800">{invalid}</p>}
          </div>
        ) : (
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
        {check && d.method && !done && (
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
              {!check ? (
                <button disabled={!!invalid} className={primary} onClick={() => setCheck(true)}>
                  Revisar total
                </button>
              ) : (
                <>
                  {!uncertain && (
                    <button
                      disabled={busy}
                      className={secondary}
                      onClick={() => {
                        setCheck(false)
                        setReceived(false)
                        setError('')
                      }}
                    >
                      Editar
                    </button>
                  )}
                  <button className={primary} disabled={busy || !!(d.method && !received)} onClick={submit}>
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
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
