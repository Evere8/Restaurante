'use client'
import { useEffect, useState, useRef } from 'react'
import { BellRing, ReceiptText, Check, Star, Instagram, Facebook, Share2, Volume2 } from 'lucide-react'
import { salon, methods, bill } from '@/lib/salon.mjs'
import { toast } from 'sonner'

export function Redes({ links = {}, paid = false }) {
  const [share, setShare] = useState(false)
  const [warning, setWarning] = useState('')
  useEffect(() => {
    setShare(Boolean(navigator.share && navigator.canShare))
  }, [])
  const photo = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setWarning('')
    try {
      if (!navigator.canShare({ files: [file] })) throw Error()
      await navigator.share({ files: [file] })
    } catch (err) {
      if (err.name !== 'AbortError') setWarning('Abrí Instagram para subir tu foto desde la galería.')
    }
  }
  if (!paid && !links.maps && !links.instagram && !links.facebook) return null
  return (
    <div className="bg-white border rounded-2xl p-4 my-4 text-gray-900">
      <h3 className="font-bold">{paid ? '¡Gracias por tu visita!' : 'Compartí tu experiencia'}</h3>
      {paid && <p className="text-sm text-green-800">Pago confirmado por el local.</p>}
      <div className="flex flex-wrap gap-2 mt-3 text-sm">
        {[
          [links.maps, 'Dejar reseña en Google Maps', Star],
          [links.instagram, 'Instagram', Instagram],
          [links.facebook, 'Facebook', Facebook],
        ].map(([url, title, Icon]) =>
          url ? (
            <a
              key={title}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex gap-2 items-center rounded-xl border px-3 py-3"
            >
              <Icon size={16} />
              {title}
            </a>
          ) : null,
        )}
        {links.instagram && share && (
          <label className="flex gap-2 items-center cursor-pointer rounded-xl border px-3 py-3">
            <Share2 size={16} />
            Compartir foto
            <input className="sr-only" type="file" accept="image/*" onChange={photo} />
          </label>
        )}
      </div>
      {links.instagram && (
        <p className="mt-2 text-xs text-gray-600">
          {warning ||
            (share
              ? 'Elegí una foto y seleccioná Instagram si aparece entre tus aplicaciones.'
              : 'Podés subir la foto en Instagram y etiquetar al local.')}
        </p>
      )}
    </div>
  )
}

export function AtencionMesa({ local, token, visit, mesa, order, links, onRequest }) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [sent, setSent] = useState('')
  const [form, setForm] = useState({ factura: false, ruc: '', razon: '', metodo: '' })
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(false)
  const receipt = order?.solicitud || sent
  const table = order?.mesa || mesa
  useEffect(() => {
    if (!cooldown) return
    const t = setTimeout(() => {
      setCooldown(false)
      setMessage('')
    }, 30000)
    return () => clearTimeout(t)
  }, [cooldown])
  if (!table || order?.estado === 'PAGADO') return null
  async function send(action) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (action === 'bill') bill(form)
      const result = await salon(action, {
        local,
        token,
        visit,
        order: order?.id,
        ...(action === 'bill' ? form : {}),
      })
      if (action === 'call') {
        setMessage(
          result.state === 'ATENDIDO'
            ? 'El equipo ya recibió tu llamado.'
            : 'Avisamos al mesero de la mesa ' + table + '.',
        )
        setCooldown(true)
      } else {
        setSent(result.state)
        setOpen(false)
        setForm({ factura: false, ruc: '', razon: '', metodo: '' })
        onRequest?.(order.id, result.state)
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="bg-white rounded-2xl border p-3 text-gray-900 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="font-semibold">Mesa {table}</span>
        <button
          className="flex items-center gap-2 rounded-xl px-3 py-3 bg-slate-800 text-white text-sm disabled:opacity-60"
          disabled={busy || cooldown}
          onClick={() => send('call')}
        >
          <BellRing size={17} />
          {cooldown ? 'Mesero avisado' : 'Llamar al mesero'}
        </button>
      </div>
      {message && (
        <p className="text-green-800 text-sm" role="status">
          {message}
        </p>
      )}
      {order?.estado === 'ENTREGADO' && !receipt && (
        <>
          <button
            type="button"
            onClick={() => {
              setOpen(!open)
              setError('')
            }}
            aria-expanded={open}
            className="w-full flex justify-center gap-2 items-center py-3 rounded-xl font-semibold bg-orange-600 text-white"
          >
            <ReceiptText size={18} />
            {open ? 'Cerrar solicitud' : 'Pedir la cuenta'}
          </button>
          {open && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault()
                send('bill')
              }}
            >
              <fieldset>
                <legend className="text-sm font-semibold mb-2">¿Cómo vas a pagar?</legend>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(methods).map(([id, name]) => (
                    <label
                      key={id}
                      className={
                        'flex items-center gap-2 text-sm rounded-xl px-2 py-3 border ' +
                        (form.metodo === id ? 'bg-orange-50 border-orange-500' : '')
                      }
                    >
                      <input
                        type="radio"
                        name="metodo"
                        checked={form.metodo === id}
                        onChange={() => setForm({ ...form, metodo: id })}
                        required
                      />
                      {name}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-center gap-2 text-sm font-medium py-1">
                <input
                  className="h-5 w-5"
                  type="checkbox"
                  checked={form.factura}
                  onChange={(e) => setForm({ ...form, factura: e.target.checked })}
                />
                Necesito factura
              </label>
              {form.factura && (
                <div className="space-y-3">
                  <label className="block text-sm">
                    RUC o número de cédula
                    <input
                      className="border p-3 block w-full mt-1 rounded-lg text-base"
                      autoComplete="off"
                      placeholder="1234567-8"
                      value={form.ruc}
                      onChange={(e) => setForm({ ...form, ruc: e.target.value })}
                      required
                      maxLength={22}
                    />
                  </label>
                  <label className="block text-sm">
                    Nombre o razón social
                    <input
                      className="border p-3 block w-full mt-1 rounded-lg text-base"
                      placeholder="Nombre para la factura"
                      value={form.razon}
                      onChange={(e) => setForm({ ...form, razon: e.target.value })}
                      required
                      maxLength={110}
                    />
                  </label>
                </div>
              )}
              <p className="text-xs text-slate-600">
                El mesero llevará {form.factura ? 'la factura y ' : ''}
                {form.metodo.startsWith('TARJETA')
                  ? 'el POS'
                  : form.metodo === 'QR'
                    ? 'el QR de pago'
                    : 'la cuenta'}{' '}
                a tu mesa. Vas a pagar en persona.
              </p>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl py-3 bg-green-700 text-white font-medium disabled:opacity-50"
              >
                {busy ? 'Enviando…' : 'Enviar solicitud'}
              </button>
            </form>
          )}
        </>
      )}
      {receipt && (
        <>
          <div role="status" className="bg-green-50 text-green-900 rounded-xl p-3 text-sm">
            <Check size={16} className="inline mr-1" />
            {receipt === 'ATENDIDO'
              ? 'El equipo está atendiendo tu solicitud.'
              : 'Ya pediste la cuenta.'}{' '}
            El pago queda pendiente de confirmación en el local.
          </div>
          <Redes links={links} />
        </>
      )}
      {error && (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function tone(ctx, type) {
  const sequence = type === 'MOZO' ? [1550, 1050, 1550] : [560, 740, 920, 740]
  sequence.forEach((hz, i) => {
    const start = ctx.currentTime + i * 0.19
    const o = ctx.createOscillator(),
      g = ctx.createGain()
    o.type = 'triangle'
    o.frequency.value = hz
    g.gain.setValueAtTime(0, start)
    g.gain.linearRampToValueAtTime(0.26, start + 0.012)
    g.gain.exponentialRampToValueAtTime(0.001, start + 0.18)
    o.connect(g)
    g.connect(ctx.destination)
    o.start(start)
    o.stop(start + 0.19)
  })
}
export function AvisosSalon({ local, sound, charge, refresh }) {
  const [alerts, setAlerts] = useState([]),
    [error, setError] = useState(''),
    [audio, setAudio] = useState(false)
  const ctx = useRef(),
    seen = useRef(new Set()),
    version = useRef(0),
    reload = useRef(refresh)
  reload.current = refresh
  function enable(test) {
    try {
      const C = window.AudioContext || window.webkitAudioContext
      const c = ctx.current ?? new C()
      ctx.current = c
      c.resume()
        .then(() => {
          setAudio(c.state === 'running')
          if (test) tone(c, 'MOZO')
        })
        .catch(() => setAudio(false))
    } catch {
      setAudio(false)
    }
  }
  useEffect(
    () => () => {
      ctx.current?.close().catch(() => {})
    },
    [],
  )
  useEffect(() => {
    if (!sound) return
    const unlock = () => {
      if (ctx.current?.state !== 'running') enable(false)
    }
    window.addEventListener('pointerdown', unlock)
    return () => window.removeEventListener('pointerdown', unlock)
  }, [sound])
  useEffect(() => {
    if (!local) return
    let active = true,
      timer,
      controller
    async function poll() {
      const rev = version.current
      controller = new AbortController()
      try {
        const rows = await salon('alerts', { local }, controller.signal)
        if (!active || rev !== version.current) return
        setError('')
        setAlerts(rows)
        const incoming = rows.filter((row) => !seen.current.has(row.id))
        if (incoming.length) reload.current?.()
        if (sound && incoming.length && ctx.current?.state === 'running') {
          const kinds = [...new Set(incoming.map((r) => r.tipo))]
          kinds.forEach((k, i) => {
            if (i === 0) tone(ctx.current, k)
            else
              setTimeout(() => {
                if (active && ctx.current?.state === 'running') tone(ctx.current, k)
              }, 850)
          })
        }
        seen.current = new Set(rows.map((row) => row.id))
      } catch (e) {
        if (active) setError(e.message)
      } finally {
        if (active) timer = setTimeout(poll, 4500)
      }
    }
    poll()
    return () => {
      active = false
      clearTimeout(timer)
      controller?.abort()
    }
  }, [local, sound])
  async function acknowledge(id) {
    try {
      await salon('ack', { id, local })
      version.current++
      setAlerts((list) => list.filter((x) => x.id !== id))
    } catch (e) {
      toast.error(e.message)
    }
  }
  return (
    <div className="mb-2 space-y-2">
      {sound && (
        <button
          className="inline-flex items-center gap-2 text-sm text-slate-700 bg-white border px-3 py-2 rounded-lg"
          onClick={() => enable(true)}
        >
          <Volume2 size={16} />
          {audio ? 'Probar tono de mesa' : 'Activar y probar avisos de mesa'}
        </button>
      )}
      {error && (
        <p role="status" className="text-sm p-2 bg-red-50 text-red-800">
          Avisos de salón sin conexión. {error}
        </p>
      )}
      <div
        role="region"
        aria-label="Avisos de mesas"
        aria-live="polite"
        className="grid gap-2 md:grid-cols-2"
      >
        {alerts.map((a) => (
          <div
            key={a.id}
            className={
              'border rounded-xl p-3 flex flex-wrap gap-3 justify-between items-center ' +
              (a.tipo === 'MOZO'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-blue-50 border-blue-300 text-blue-950')
            }
          >
            <div>
              <div className="flex items-center font-bold gap-2">
                {a.tipo === 'MOZO' ? <BellRing size={18} /> : <ReceiptText size={18} />}Mesa {a.mesa} ·{' '}
                {a.tipo === 'MOZO' ? 'Llama al mesero' : 'Pide la cuenta'}
              </div>
              <div className="text-sm mt-1">
                {new Date(a.creado).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit' })}
                {a.cuenta && ' · ' + a.cuenta}
                {a.metodo && ' · ' + methods[a.metodo]}
                {a.metodo?.startsWith('TARJETA') && ' · Llevar POS'}
                {a.metodo === 'QR' && ' · Llevar QR'}
                {a.factura && ' · Con factura'}
              </div>
            </div>
            <div className="flex gap-2">
              {a.pedido && a.canCharge && (
                <button
                  className="rounded-lg px-3 py-2 text-sm bg-blue-800 text-white"
                  onClick={() => charge(a.pedido)}
                >
                  Abrir cobro
                </button>
              )}
              <button
                className="bg-white border rounded-lg text-sm px-3 py-2"
                onClick={() => acknowledge(a.id)}
              >
                Atendido
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
