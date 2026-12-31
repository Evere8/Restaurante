'use client'
import { useState, useRef, useId, useEffect } from 'react'
import { AreaChart, Area, ResponsiveContainer, Tooltip, CartesianGrid, XAxis, YAxis } from 'recharts'
import { useCurrency } from '@/contexts/CurrencyContext'
import { methods, salon, canReport } from '@/lib/salon.mjs'
import { metrics, chartRange } from '@/lib/vozTablero.mjs'
import { display } from '@/lib/voz.mjs'
import { toast } from 'sonner'
const eventName = 'crm:graficos'
const layoutKey = (local, user) => 'graficos-caja-v1:' + local + ':' + user.id
const owner = (user) => canReport(user) && ['ADMIN', 'GERENTE', 'DESARROLLADOR'].includes(user.rol)
function read(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (!Array.isArray(saved)) return []
    return saved
      .filter((c) => {
        try {
          chartRange(c)
          return true
        } catch {
          return false
        }
      })
      .slice(0, 4)
  } catch {
    return []
  }
}
export function editCharts(local, user, c) {
  if (!owner(user)) throw Error('Solo administración puede personalizar el inicio.')
  const key = layoutKey(local, user)
  const old = read(key)
  let next = old.filter((x) => x.metric !== c.metric)
  if (c.mode === 'undo') {
    if (localStorage.getItem(key + '-prev') == null) throw Error('No hay cambios para deshacer.')
    next = read(key + '-prev')
  } else if (c.mode === 'remove') {
    if (next.length === old.length) throw Error('Ese gráfico no está en el inicio.')
  } else {
    chartRange(c)
    if (next.length >= 4) throw Error('Ya tenés cuatro gráficos. Quitá uno para agregar otro.')
    next.unshift({ ...c, mode: 'pin' })
  }
  localStorage.setItem(key + '-prev', JSON.stringify(old))
  localStorage.setItem(key, JSON.stringify(next))
  window.dispatchEvent(new Event(eventName))
  return c.mode === 'undo'
    ? 'Se recuperó el tablero anterior.'
    : c.mode === 'remove'
      ? 'Gráfico quitado del inicio.'
      : 'Gráfico guardado en el inicio de este navegador.'
}
function Chart({ c, data }) {
  const { formatCurrency: money } = useCurrency()
  const id = useId().replace(/:/g, '')
  const isCount = ['pedidos', 'unidades', 'productos', 'producto'].includes(c.metric)
  const fmt = (x) => (x == null ? 'Sin estimación' : isCount ? Number(x).toLocaleString('es-PY') : money(x))
  const { points, start, end } = data
  const last = points.at(-1)
  const max = Math.max(1, ...points.map((p) => Math.abs(p.value || 0)))
  const bars = c.style === 'bars'
  const color = c.metric === 'ganancia' ? '#047857' : '#c2410c'
  const missing = points.filter((p) => p.value === null)
  return (
    <>
      <p className="text-xs text-slate-500 mb-3">
        {display(start)} – {display(end)} · Paraguay
        {c.product && <span className="block mt-1 font-semibold">Productos que contienen «{c.product}»</span>}
      </p>
      {!points.length || points.every((p) => p.tickets === 0) ? (
        <p className="text-sm">Sin cobros en este período.</p>
      ) : bars ? (
        <div className="space-y-3 max-h-72 overflow-auto">
          {points.map((p) => (
            <div key={p.name}>
              <div className="flex gap-2 justify-between text-xs mb-1">
                <span>{p.name.replaceAll('_', ' ')}</span>
                <b className="shrink-0">{fmt(p.value)}</b>
              </div>
              <div className="bg-slate-100 rounded-full h-2">
                <div
                  style={{
                    width: (100 * Math.abs(p.value || 0)) / max + '%',
                    backgroundColor: p.value < 0 ? '#b91c1c' : color,
                  }}
                  className="h-full rounded-full"
                />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <p className="text-xl font-semibold">
            {fmt(last?.value)} <span className="text-sm font-normal text-slate-500">{last?.name}</span>
          </p>
          <div className="w-full h-48 mt-2">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={points} margin={{ top: 12, right: 18, bottom: 0, left: 2 }}>
                <defs>
                  <linearGradient id={'graf' + id} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={color} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="#e2e8f0" />
                <XAxis
                  dataKey="name"
                  fontSize={11}
                  minTickGap={15}
                  tickMargin={6}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  width={54}
                  fontSize={11}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={!isCount}
                  tickFormatter={(x) =>
                    Number(x).toLocaleString('es-PY', { notation: 'compact', maximumFractionDigits: 1 })
                  }
                />
                <Tooltip formatter={(v) => [fmt(v), metrics[c.metric]]} />
                <Area
                  dataKey="value"
                  type="monotone"
                  strokeWidth={2.5}
                  stroke={color}
                  dot={{ r: 3.5, fill: '#fff', strokeWidth: 2 }}
                  activeDot={{ r: 5 }}
                  fill={'url(#graf' + id + ')'}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer py-2">Ver importes y cantidades</summary>
            {points.map((p) => (
              <p key={p.name} className="flex justify-between border-t py-1">
                {p.name}
                <b>{fmt(p.value)}</b>
              </p>
            ))}
          </details>
        </>
      )}
      {c.metric === 'ganancia' && (
        <p className="text-xs text-slate-600 mt-2">
          Ventas netas menos el costo actual de los productos. Excluye propinas y gastos fijos.
        </p>
      )}
      {!!missing.length && (
        <p className="text-xs text-amber-900 mt-2">
          Faltan costos o productos en {missing.map((p) => p.name).join(', ')}. Completá los costos en Menú
          para estimar la ganancia.
        </p>
      )}
    </>
  )
}
function Saved({ local, c, remove }) {
  const [data, set] = useState(null)
  const [error, fail] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    let loading = false
    async function load() {
      if (loading || document.hidden) return
      loading = true
      try {
        const res = await salon('chart', { local, chart: c }, controller.signal)
        if (!controller.signal.aborted) {
          set(res)
          fail('')
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          set(null)
          fail(e.message)
        }
      } finally {
        loading = false
      }
    }
    load()
    const timer = setInterval(load, 180000)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('crm:cobrado', load)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('crm:cobrado', load)
    }
  }, [local, c])
  return (
    <section className="bg-white p-4 md:p-5 rounded-xl border min-w-0 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{metrics[c.metric]}</h2>
        <button type="button" className="text-xs text-slate-600 py-2 pl-3" onClick={remove}>
          Quitar
        </button>
      </div>
      {data ? <Chart c={c} data={data} /> : <p className="text-sm">{error || 'Actualizando…'}</p>}
    </section>
  )
}
export function MisGraficos({ local, user }) {
  const [cards, show] = useState([])
  const key = user && owner(user) ? layoutKey(local, user) : null
  useEffect(() => {
    const load = () => show(key ? read(key) : [])
    load()
    window.addEventListener(eventName, load)
    window.addEventListener('storage', load)
    return () => {
      window.removeEventListener(eventName, load)
      window.removeEventListener('storage', load)
    }
  }, [key])
  if (!key || !cards.length) return null
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">
      {cards.map((c) => (
        <Saved
          key={key + JSON.stringify(c)}
          local={local}
          c={c}
          remove={() => {
            try {
              const result = editCharts(local, user, { ...c, mode: 'remove' })
              toast(result, {
                action: { label: 'Deshacer', onClick: () => editCharts(local, user, { mode: 'undo' }) },
              })
            } catch (e) {
              toast.error(e.message)
            }
          }}
        />
      ))}
    </div>
  )
}
export function VistaGrafico({ local, user, data }) {
  const [status, set] = useState(data.status)
  function change(mode) {
    try {
      set(editCharts(local, user, { ...data.chart, mode }))
    } catch (e) {
      toast.error(e.message)
    }
  }
  return (
    <div className="border-t mt-4 pt-4">
      {data.points && (
        <>
          <h3 className="font-semibold">{metrics[data.chart.metric]}</h3>
          <Chart c={data.chart} data={data} />
        </>
      )}
      {status ? (
        <p className="text-sm mt-2 text-emerald-800" role="status">
          {status}{' '}
          <a href="/dashboard" className="underline">
            Ver inicio
          </a>{' '}
          <button className="underline ml-3" onClick={() => change('undo')}>
            Deshacer
          </button>
        </p>
      ) : (
        owner(user) && (
          <button
            className="rounded-lg py-2 px-3 bg-emerald-800 text-white text-sm mt-3"
            onClick={() => change('pin')}
          >
            Fijar en mi inicio
          </button>
        )
      )}
    </div>
  )
}
export function CobrarVoz({ data, dismiss, refresh }) {
  const [choice, open] = useState(null)
  const frame = useRef(null)
  const { formatCurrency } = useCurrency()
  useEffect(() => {
    function paid(e) {
      if (
        !frame.current ||
        e.origin !== location.origin ||
        e.source !== frame.current.contentWindow ||
        e.data?.type !== 'crm-restaurante:payment-complete'
      )
        return
      window.dispatchEvent(new Event('crm:cobrado'))
      refresh?.()
      dismiss()
    }
    window.addEventListener('message', paid)
    return () => window.removeEventListener('message', paid)
  }, [dismiss, refresh])
  if (choice)
    return (
      <div className="fixed inset-0 z-[100] bg-white flex flex-col">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <b>Revisá el cobro · {choice.name}</b>
          <button className="text-sm underline" onClick={() => open(null)}>
            Volver
          </button>
        </div>
        <iframe
          ref={frame}
          className="w-full flex-1 border-0"
          title="Revisar y confirmar el cobro"
          src={
            '/cobro?embed=1&pedido=' +
            encodeURIComponent(choice.id) +
            '&metodoVoz=' +
            encodeURIComponent(data.method)
          }
        />
      </div>
    )
  return (
    <div className="border-t pt-4 mt-4 space-y-3">
      <h3 className="font-semibold">Revisá el cobro</h3>
      {!data.choices.length ? (
        <p>No encontré pedidos entregados sin pago para esa mesa o cliente.</p>
      ) : (
        <>
          <p className="text-sm">
            Elegí el pedido y confirmá en Caja cuando recibas el pago.{' '}
            {data.method === 'TRANSFERENCIA'
              ? 'Método sugerido · Transferencia'
              : methods[data.method]
                ? 'Método sugerido · ' + methods[data.method]
                : ''}
          </p>
          {data.choices.map((o) => (
            <button
              key={o.id}
              onClick={() => open(o)}
              className="block w-full text-left border rounded-xl p-3 hover:bg-orange-50"
            >
              <b>
                {o.name} · {o.mesa ? 'Mesa ' + o.mesa : 'Mostrador'} · {formatCurrency(o.total)}
              </b>
              <span className="block text-sm">{o.items.join(' · ')}</span>
              <span className="block text-sm text-orange-800 mt-2">Abrir caja · #{o.id.slice(0, 6)}</span>
            </button>
          ))}
        </>
      )}
    </div>
  )
}
export function DetalleCobros({ rows, fmt }) {
  if (!rows?.length) return null
  return (
    <details open className="text-sm my-3">
      <summary className="cursor-pointer font-semibold">
        Detalle de los últimos {rows.length} cobros del período
      </summary>
      <div className="max-h-60 overflow-auto">
        {rows.map((o) => (
          <div key={o.id} className="flex gap-2 justify-between py-2 border-b">
            <span className="break-words">
              {o.name}
              <small className="block text-slate-600">
                {new Date(o.date).toLocaleString('es-PY', { timeZone: 'America/Asuncion' })} ·{' '}
                {o.method?.replaceAll('_', ' ')}
              </small>
            </span>
            <b className="shrink-0">
              {fmt(o.total + o.tip)}
              {o.tip > 0 && <small className="block font-normal">Incluye {fmt(o.tip)} de propina</small>}
            </b>
          </div>
        ))}
      </div>
    </details>
  )
}
