'use client'
import { useEffect, useState, useRef } from 'react'
import { salon } from '@/lib/salon.mjs'
import { ownerAI, weekDays, validDesign } from '@/lib/asistente.mjs'
import { localDay } from '@/lib/voz.mjs'
import { clean } from '@/lib/accionesVoz.mjs'
import { useCurrency } from '@/contexts/CurrencyContext'
import { Check, Plus, Trash2, WandSparkles, Undo2 } from 'lucide-react'

const input = 'block w-full min-w-0 rounded-lg mt-1 px-3 py-2 border bg-white text-slate-900 text-sm'
const primary = 'rounded-lg bg-orange-700 text-white font-medium px-3 py-2 text-sm disabled:opacity-50'
const secondary = 'rounded-lg bg-slate-100 text-slate-800 font-medium px-3 py-2 text-sm disabled:opacity-50'
const types = { text: 'Texto', number: 'Número', date: 'Fecha', check: 'Casilla' }
const event = 'crm:diseno'
const notify = () => window.dispatchEvent(new Event(event))

export function useDesign(local, user, orders = false) {
  const [state, set] = useState(null)
  useEffect(() => {
    if (!local || !user?.id || (!orders && !ownerAI(user))) return
    let current = true,
      n = 0
    function load() {
      const seq = ++n
      salon(orders ? 'orderLayout' : 'myDesign', { local })
        .then((data) => {
          if (current && seq === n) set({ local, id: user.id, value: orders ? data : data.current })
        })
        .catch(() => {})
    }
    load()
    const visible = () => {
      if (!document.hidden) load()
    }
    window.addEventListener(event, load)
    document.addEventListener('visibilitychange', visible)
    return () => {
      current = false
      window.removeEventListener(event, load)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [local, user?.id, orders, ownerAI(user)])
  return state && state.local === local && state?.id === user?.id && (orders || ownerAI(user))
    ? state.value || {}
    : {}
}

function Expense({ spec, local }) {
  const { formatCurrency: fmt } = useCurrency()
  const [rows, set] = useState(null)
  const [error, fail] = useState('')
  useEffect(() => {
    let live = true
    set(null)
    fail('')
    salon('expenseView', { local, filter: spec.filter })
      .then((r) => {
        if (live) set(r.rows)
      })
      .catch((e) => {
        if (live) fail(e.message)
      })
    return () => {
      live = false
    }
  }, [local, spec.filter])
  const total = (paid) =>
    (rows || [])
      .filter((r) => (r.estado === 'pagado') === paid && r.estado !== 'cancelado')
      .reduce((sum, r) => sum + Number(r.monto), 0)
  return (
    <section className="space-y-3">
      <h3 className="font-semibold text-base">Gastos de {spec.filter}</h3>
      {error ? (
        <p role="alert">{error}</p>
      ) : !rows ? (
        <p>Buscando movimientos…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 text-sm">
            {[false, true].map((paid) => (
              <div
                key={String(paid)}
                className={
                  'p-3 rounded-lg ' + (paid ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-950')
                }
              >
                {paid ? 'Pagados' : 'Pendientes'}
                <strong className="block text-lg">{fmt(total(paid))}</strong>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            {rows.length} coincidencias entre los últimos 5.000 gastos.
          </p>
          <div className="max-h-48 overflow-auto">
            {rows.map((r) => (
              <div key={r.id} className="flex justify-between gap-2 py-2 text-sm border-t">
                <span>
                  {r.nombre} · {r.estado}
                </span>
                <b>{fmt(r.monto)}</b>
              </div>
            ))}
          </div>
          <a href="/pagos" className="text-sm font-semibold text-orange-700 underline">
            Gestionar en Pagos
          </a>
        </>
      )}
    </section>
  )
}
function Module({ spec, local, preview = false }) {
  const [values, set] = useState([])
  const [records, list] = useState(null)
  const [error, fail] = useState(''),
    [saving, save] = useState(false)
  const lock = useRef(false)
  useEffect(() => {
    if (preview) return
    let live = true
    salon('moduleList', { local, module: spec.id })
      .then((r) => {
        if (live) list(r)
      })
      .catch((e) => {
        if (live) fail(e.message)
      })
    return () => {
      live = false
    }
  }, [spec.id, local, preview])
  const fields = spec.fields.map(
    (f, i) => values[i] ?? (f.kind === 'check' ? false : f.kind === 'date' ? localDay() : ''),
  )
  async function submit(e) {
    e.preventDefault()
    if (preview || !records || lock.current) return
    lock.current = true
    save(true)
    fail('')
    try {
      list(
        await salon('moduleSave', {
          local,
          module: spec.id,
          values: fields,
          confirmed: true,
          revision: records.revision,
        }),
      )
      set([])
    } catch (e) {
      fail(e.message)
    } finally {
      save(false)
      lock.current = false
    }
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <h3 className="font-semibold text-base capitalize">{spec.title || 'Nueva sección'}</h3>
      <div className="grid sm:grid-cols-2 gap-3">
        {spec.fields.map((f, i) => (
          <label className="text-sm" key={i}>
            {f.label}
            <input
              type={f.kind === 'check' ? 'checkbox' : f.kind}
              maxLength={180}
              step={f.kind === 'number' ? 'any' : undefined}
              {...(f.kind === 'check' ? { checked: fields[i] } : { value: fields[i] })}
              className={f.kind === 'check' ? 'block mt-2 size-5 accent-orange-700' : input}
              onChange={(e) =>
                set(
                  fields.map((x, j) =>
                    j === i ? (f.kind === 'check' ? e.target.checked : e.target.value) : x,
                  ),
                )
              }
            />
          </label>
        ))}
      </div>
      {error && (
        <p className="text-red-700 text-sm" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={preview || !records || saving} className={primary}>
        {saving ? 'Guardando…' : 'Guardar registro'}
      </button>
      {records && (
        <div className="overflow-auto max-h-64 text-sm">
          <table className="min-w-full text-left">
            <thead>
              <tr>
                {spec.fields.map((f, i) => (
                  <th className="py-2 pr-3" key={i}>
                    {f.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {records.rows.map((r) => (
                <tr key={r.id} className="border-t">
                  {r.values.map((v, i) => (
                    <td key={i} className="py-2 pr-3 break-words">
                      {typeof v === 'boolean' ? (v ? 'Sí' : 'No') : v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!records.rows.length && <p className="py-2 text-slate-500">Todavía no hay registros.</p>}
        </div>
      )}
    </form>
  )
}

export function MySections({ local, design }) {
  if (!design?.expenses && !design?.modules?.length) return null
  return (
    <div className="grid lg:grid-cols-2 gap-4 mb-6 items-start">
      {design.expenses && (
        <div className="bg-white text-slate-900 rounded-xl border p-4 min-w-0">
          <Expense spec={design.expenses} local={local} />
        </div>
      )}
      {design.modules?.map((m) => (
        <div className="bg-white text-slate-900 rounded-xl border p-4 min-w-0" key={m.id}>
          <Module spec={m} local={local} />
        </div>
      ))}
    </div>
  )
}

// Código exportable y vista interactiva comparten el mismo esquema de campos.
// Las etiquetas se serializan como datos y nunca se ejecuta texto del usuario.
function sourceFor(spec) {
  const data = JSON.stringify(validDesign(spec), null, 2).replaceAll('<', '\\u003c')
  return `'use client'
import {useState} from 'react'
export const specification = ${data}
export default function Section({onSave, rows = []}) {
  const [draft,set]=useState({})
  return <section>
    <h2>{specification.title}</h2>
    <form onSubmit={async e=>{e.preventDefault();await onSave(specification.fields.map((f,i)=>draft[i]??(f.kind==='check'?false:'')));set({})}}>
      {specification.fields.map(({label,kind},i)=><label key={i}>{label}
        <input type={kind==='check'?'checkbox':kind} {...(kind==='check'?{checked:!!draft[i]}:{value:draft[i]??''})}
          onChange={e=>set({...draft,[i]:kind==='check'?e.target.checked:e.target.value})}/>
      </label>)}
      <button>Guardar registro</button>
    </form>
    <table><thead><tr>{specification.fields.map((f,i)=><th key={i}>{f.label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id}>{row.values.map((v,j)=><td key={j}>{String(v)}</td>)}</tr>)}</tbody></table>
  </section>
}`
}

export function DesignReview({ data, local, user, close }) {
  const [s, set] = useState(data.spec)
  const [query, Q] = useState('')
  const [error, fail] = useState(''),
    [busy, B] = useState(false),
    [done, D] = useState(null)
  const lock = useRef(false)
  const { formatCurrency: fmt } = useCurrency()
  if (!ownerAI(user)) return null
  const patch = (part) => {
    set({ ...s, ...part })
    fail('')
  }
  const update = (i, f) => patch({ fields: s.fields.map((v, j) => (j === i ? { ...v, ...f } : v)) })
  const promo = s.type === 'promo'
  const product = data.menu?.find((p) => p.id === s.id)
  const orders = s.type === 'orders'
  const apply = async (undo = false) => {
    if (lock.current) return
    B(true)
    lock.current = true
    fail('')
    try {
      if (promo) {
        if (!product || !s.percent || s.day === '') throw Error('Seleccioná un producto, porcentaje y día.')
        const saved = await salon('voicePromo', {
          local,
          confirmed: true,
          key: data.key,
          id: s.id,
          day: Number(s.day),
          percent: Number(s.percent),
          price: Number(product.precio_base),
        })
        D({ message: 'Promoción guardada · ' + saved.name })
        window.dispatchEvent(new Event('crm:promos'))
      } else {
        const spec = undo || s.type === 'undo' ? { type: 'undo' } : validDesign(s)
        const result = await salon('applyDesign', {
          local,
          confirmed: true,
          spec,
          revision: done?.revision ?? data.revision,
        })
        D({
          ...result,
          message:
            spec.type === 'undo' ? 'Vista anterior restaurada.' : 'Cambio publicado en el restaurante.',
        })
        notify()
      }
    } catch (e) {
      fail(e.message)
    } finally {
      B(false)
      lock.current = false
    }
  }
  const exportCode = () => {
    try {
      const url = URL.createObjectURL(new Blob([sourceFor(s)], { type: 'text/plain' }))
      const a = document.createElement('a')
      a.download = 'Seccion.jsx'
      a.href = url
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    } catch (e) {
      fail(e.message)
    }
  }
  const preview = () => {
    if (promo)
      return (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label>
              Día de la semana
              <select className={input} value={s.day} onChange={(e) => patch({ day: e.target.value })}>
                <option value="">Elegí un día</option>
                {weekDays.map((v, i) => (
                  <option value={i} key={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Descuento (%)
              <input
                type="number"
                min={1}
                max={95}
                className={input}
                value={s.percent}
                onChange={(e) => patch({ percent: e.target.value })}
              />
            </label>
          </div>
          <input
            className={input}
            placeholder="Buscar en la carta"
            value={query}
            onChange={(e) => {
              Q(e.target.value)
              patch({ id: '' })
            }}
          />
          <select
            className={input}
            aria-label="Producto de la promoción"
            value={s.id || ''}
            onChange={(e) => patch({ id: e.target.value })}
          >
            <option value="">Elegí el producto</option>
            {data.menu
              .filter((p) => clean(p.nombre).includes(clean(query)))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre} · {fmt(p.precio_base)}
                </option>
              ))}
          </select>
          {product && s.day !== '' && Number(s.percent) >= 1 && Number(s.percent) <= 95 && (
            <div className="rounded-lg bg-amber-50 p-3">
              <b>
                {product.nombre} · {fmt(Math.round(product.precio_base * (1 - s.percent / 100)))}
              </b>
              <p>
                Se repetirá cada {weekDays[s.day]} en el horario de Paraguay. Podés desactivarla en Menú
                Digital.
              </p>
            </div>
          )}
        </div>
      )
    if (orders)
      return (
        <div className="space-y-3">
          <label>
            Vista de Pedidos
            <select value={s.layout} className={input} onChange={(e) => patch({ layout: e.target.value })}>
              <option value="normal">Original</option>
              <option value="compact">Compacta</option>
              <option value="wide">Tarjetas grandes</option>
            </select>
          </label>
          <div className={'grid gap-2 ' + (s.layout === 'wide' ? '' : 'grid-cols-2')}>
            {['Mesa 2 · Café con leche', 'Mesa 4 · Mbejú'].map((v, i) => (
              <div
                key={i}
                className={'rounded-lg border bg-white ' + (s.layout === 'compact' ? 'text-xs p-2' : 'p-4')}
              >
                <b>{v}</b>
                <p className="text-orange-700">{i ? 'Preparando' : 'Nuevo'}</p>
              </div>
            ))}
          </div>
          <p>Ejemplo con pedidos ficticios. Se aplicará a la pantalla de Pedidos del local.</p>
        </div>
      )
    if (s.type === 'rank')
      return (
        <div className="grid gap-2">
          {(s.first
            ? ['Productos más vendidos', 'Resumen y ventas']
            : ['Resumen y ventas', 'Productos más vendidos']
          ).map((t, i) => (
            <div key={t} className="rounded-lg border bg-white p-3">
              <b>
                {i + 1} · {t}
              </b>
              {t.includes('Productos') && <div className="my-2 h-2 rounded-full bg-orange-400 w-3/4" />}
            </div>
          ))}
        </div>
      )
    if (s.type === 'expenses')
      return (
        <div className="space-y-3">
          <label>
            Buscar gastos de
            <input
              className={input}
              value={s.filter}
              maxLength={42}
              onChange={(e) => patch({ filter: e.target.value })}
            />
          </label>
          {s.filter === data.spec.filter && s.filter.length >= 2 && <Expense local={local} spec={s} />}
          <p className="text-xs">
            Esta sección agrupa los gastos de Pagos por nombre, categoría y notas. No registra gastos nuevos.
          </p>
        </div>
      )
    if (s.type === 'undo')
      return <p>Se recuperará el diseño anterior del local. Los registros de las secciones se conservarán.</p>
    if (s.type === 'module')
      return (
        <div className="space-y-3">
          <label>
            Nombre de la sección
            <input
              className={input}
              maxLength={48}
              value={s.title}
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          {s.fields.map((f, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-1">
              <input
                className={input}
                value={f.label}
                maxLength={30}
                aria-label={'Campo ' + (i + 1)}
                onChange={(e) => update(i, { label: e.target.value })}
              />
              <select
                className={input}
                aria-label={'Tipo ' + (i + 1)}
                value={f.kind}
                onChange={(e) => update(i, { kind: e.target.value })}
              >
                {Object.entries(types).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button
                className="px-2"
                aria-label={'Quitar campo ' + (i + 1)}
                disabled={s.fields.length === 1}
                onClick={() => patch({ fields: s.fields.filter((_, j) => i !== j) })}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <div className="flex gap-2 flex-wrap">
            <button
              className={secondary}
              disabled={s.fields.length >= 6}
              onClick={() => patch({ fields: [...s.fields, { kind: 'text', label: '' }] })}
            >
              <Plus size={15} className="inline" /> Campo
            </button>
            <button className={secondary} onClick={exportCode}>
              Descargar código React
            </button>
          </div>
          <div className="p-3 bg-white border rounded-xl">
            <Module spec={s} preview />
          </div>
          <p className="text-xs">
            Se creará una sección de registros en el inicio, visible solo para administración. Los campos de
            prueba no se guardan.
          </p>
        </div>
      )
  }
  return (
    <section className="mt-4 space-y-3 text-sm text-slate-800 rounded-xl p-3 border bg-slate-50">
      <h3 className="flex gap-2 font-semibold items-center text-base">
        <WandSparkles size={17} />
        {done ? 'Resultado' : 'Vista previa · ' + (promo ? 'Promoción semanal' : 'Personalización')}
      </h3>
      {done ? (
        <div className="space-y-2">
          <p role="status" className="text-emerald-800">
            <Check size={16} className="inline" /> {done.message}
          </p>
          <a className="underline mr-3" href={promo ? '/menu-digital' : orders ? '/pedidos' : '/dashboard'}>
            Ver en {promo ? 'Menú Digital' : orders ? 'Pedidos' : 'el inicio'}
          </a>
          {!promo && done.undo && (
            <button className={secondary} disabled={busy} onClick={() => apply(true)}>
              <Undo2 className="inline" size={14} /> Deshacer
            </button>
          )}
        </div>
      ) : (
        preview()
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className={secondary} disabled={busy} onClick={close}>
          {done ? 'Cerrar' : 'Descartar'}
        </button>
        {!done && (
          <button disabled={busy} className={primary} onClick={() => apply()}>
            {busy
              ? 'Guardando…'
              : promo
                ? 'Confirmar promoción'
                : s.type === 'undo'
                  ? 'Restaurar diseño'
                  : 'Publicar cambio'}
          </button>
        )}
      </div>
    </section>
  )
}
