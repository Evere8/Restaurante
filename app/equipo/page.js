'use client'
import { useEffect, useState, useRef } from 'react'
import { Bell, ChevronRight, LogOut, RefreshCw, Settings2, Clock3, ChefHat } from 'lucide-react'
import { ReporteVoz } from '@/components/ConsultaVoz'
import { etiquetas, pasos, siguiente } from '@/lib/vozEquipo.mjs'
import { uuid } from '@/lib/salon.mjs'
import { toast } from 'sonner'
const style = {
  NUEVO: 'bg-blue-100 text-blue-800',
  PREPARANDO: 'bg-amber-100 text-amber-900',
  LISTO: 'bg-emerald-100 text-emerald-900',
  ENTREGADO: 'bg-slate-100 text-slate-700',
}
const btn =
  'rounded-xl px-3 py-2 border font-medium text-sm inline-flex items-center justify-center gap-2 min-h-11 disabled:opacity-60'
const input = 'rounded-xl px-3 py-3 w-full border mt-1.5 text-base'
async function api(action, args = {}) {
  const ctrl = new AbortController(),
    t = setTimeout(() => ctrl.abort(), 14000)
  try {
    const r = await fetch('/api/equipo', {
      method: 'POST',
      cache: 'no-store',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...args }),
    })
    const data = await r.json()
    if (!r.ok) throw Object.assign(Error(data.error || 'Volvé a intentar.'), { status: r.status })
    return data
  } catch (e) {
    if (e.status) throw e
    throw Error('No se pudo conectar. Verificá tu conexión.')
  } finally {
    clearTimeout(t)
  }
}
const clave = (s) => s.trim().split('#').pop()
async function registro() {
  if (!('serviceWorker' in navigator)) throw Error('Abrí este enlace en Safari o Chrome.')
  await navigator.serviceWorker.register('/equipo-sw.js', { scope: '/equipo' })
  return navigator.serviceWorker.ready
}
function hora(d) {
  return new Date(d).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hour12: false })
}
export default function Equipo() {
  const [invite, I] = useState(''),
    [password, P] = useState(''),
    [loading, L] = useState(true),
    [busy, B] = useState(false),
    [error, E] = useState(''),
    [board, D] = useState(null),
    [view, V] = useState('Activos'),
    [prefs, S] = useState(false),
    [install, A] = useState(null),
    [awake, W] = useState(false),
    [online, O] = useState(false)
  const revision = useRef(0),
    polling = useRef(false),
    previous = useRef(null)
  const limit = useRef(null)
  function lock(msg) {
    revision.current++
    clearTimeout(limit.current)
    polling.current = false
    previous.current = null
    D(null)
    W(false)
    O(false)
    S(false)
    E(msg)
    L(false)
    toast.dismiss()
    navigator.serviceWorker
      ?.getRegistration('/equipo')
      .then((reg) => reg?.getNotifications())
      .then((all) => all?.forEach((n) => n.close()))
      .catch(() => {})
  }
  async function load(first = false) {
    const start = performance.now()
    const req = ++revision.current
    polling.current = true
    try {
      const data = await api('list')
      if (revision.current !== req) return
      const expire = () => lock('Turno finalizado. Tus pedidos se ocultaron.')
      const ms = Math.floor(data.remaining - (performance.now() - start))
      if (!(ms > 0)) return expire()
      clearTimeout(limit.current)
      limit.current = setTimeout(expire, ms)
      if (first && uuid(clave(location.hash)) && clave(location.hash) !== data.invite) {
        D(null)
        return
      }
      if (
        previous.current &&
        data.orders.some((p) => p.estado !== 'ENTREGADO' && !previous.current.has(p.id))
      )
        toast('Nuevo pedido')
      previous.current = new Set(data.orders.map((p) => p.id))
      D({ ...data, time: Date.now() })
      E('')
      O(true)
    } catch (e) {
      if (revision.current !== req) return
      O(false)
      if (e.status === 403) return lock(e.message)
      if (e.status === 401) {
        D(null)
        previous.current = null
        E(first ? '' : e.message)
      } else lock(e.message)
    } finally {
      if (req === revision.current) {
        L(false)
        polling.current = false
      }
    }
  }
  useEffect(() => {
    const fragment = clave(location.hash)
    if (uuid(fragment)) {
      localStorage.setItem('equipo_link', fragment)
      I(fragment)
    } else I(localStorage.getItem('equipo_link') || '')
    load(true)
    registro().catch(() => {})
    const prompt = (e) => {
      e.preventDefault()
      A(e)
    }
    function visibility() {
      if (document.hidden) {
        revision.current++
        polling.current = false
        D(null)
        previous.current = null
        L(true)
        toast.dismiss()
      } else load(true)
    }
    const resume = (event) => {
      if (event.persisted) load(true)
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pageshow', resume)
    const change = () => location.reload()
    window.addEventListener('beforeinstallprompt', prompt)
    window.addEventListener('hashchange', change)
    return () => {
      clearTimeout(limit.current)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('beforeinstallprompt', prompt)
      window.removeEventListener('hashchange', change)
    }
  }, [])
  useEffect(() => {
    if (!board?.invite) return
    const tick = () => {
      if (!document.hidden && !polling.current) load()
    }
    const off = () => lock('Sin conexión. Los pedidos se ocultaron por seguridad.')
    const timer = setInterval(tick, 4000)
    window.addEventListener('offline', off)
    window.addEventListener('online', tick)
    navigator.serviceWorker?.addEventListener('message', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      window.removeEventListener('offline', off)
      window.removeEventListener('online', tick)
      navigator.serviceWorker?.removeEventListener('message', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [board?.invite])
  useEffect(() => {
    if (!awake || !board?.invite) return
    let lock,
      active = true
    async function wake() {
      if (document.hidden) return
      try {
        lock = await navigator.wakeLock.request('screen')
        if (!active) lock.release()
      } catch {
        W(false)
        toast.error('Este teléfono no permite mantener la pantalla encendida.')
      }
    }
    wake()
    document.addEventListener('visibilitychange', wake)
    return () => {
      active = false
      lock?.release()
      document.removeEventListener('visibilitychange', wake)
    }
  }, [awake, board?.invite])
  async function task(f) {
    if (busy) return
    B(true)
    try {
      await f()
    } catch (e) {
      toast.error(e.message)
    } finally {
      B(false)
    }
  }
  async function login(e) {
    e.preventDefault()
    task(async () => {
      const id = clave(invite)
      if (!uuid(id)) throw Error('Pegá el enlace que recibiste por WhatsApp.')
      await api('login', { invite: id, password })
      localStorage.setItem('equipo_link', id)
      history.replaceState(null, '', '/equipo')
      P('')
      I(id)
      previous.current = null
      await load()
    })
  }
  async function out() {
    await api('logout')
    clearTimeout(limit.current)
    revision.current++
    polling.current = false
    previous.current = null
    D(null)
    E('')
    S(false)
    W(false)
    I('')
    P('')
    localStorage.removeItem('equipo_link')
    history.replaceState(null, '', '/equipo')
  }
  async function cambiar(text, p, to) {
    try {
      const r = text ? await api('voice', { text }) : await api('advance', { id: p.id, from: p.estado, to })
      if (!r.choices) {
        toast.success(r.message)
        V(to === 'ENTREGADO' || r.message.endsWith('Entregado') ? 'ENTREGADO' : 'Activos')
      }
      return r
    } finally {
      await load()
    }
  }
  async function push() {
    const on = !board.notifications
    if (!('Notification' in window) || !('PushManager' in window))
      throw Error('Instalá Pedidos en la pantalla de inicio y abrilo desde el ícono para activar avisos.')
    if (on && (await Notification.requestPermission()) !== 'granted')
      throw Error('Permití notificaciones para Pedidos en los ajustes de tu teléfono.')
    const reg = await registro()
    let sub = await reg.pushManager.getSubscription()
    if (on) {
      const { key } = await api('key')
      const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
      sub = sub || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }))
      await api('subscribe', { subscription: sub.toJSON() })
    } else {
      await api('subscribe', { subscription: null })
      await sub?.unsubscribe()
    }
    await load()
    if (on)
      await reg.showNotification('Avisos activados', {
        body: 'Te avisaremos cuando llegue un nuevo pedido.',
        icon: '/equipo192.png',
      })
  }
  const guide = (
    <div className="text-sm text-slate-600 leading-relaxed">
      {install ? (
        <button
          type="button"
          className={btn + ' mb-2 text-emerald-900'}
          onClick={async () => {
            await install.prompt()
            A(null)
          }}
        >
          Instalar Pedidos
        </button>
      ) : (
        <p>
          <b>Android</b> · Chrome → Menú → Instalar aplicación.
          <br />
          <b>iPhone</b> · Safari → Compartir → Agregar a inicio.
        </p>
      )}
      <p className="mt-1">Desde el ícono, ingresá con tu enlace y contraseña y activá los avisos.</p>
      <a href="/widgets.html" className="inline-block mt-2 text-orange-800 font-semibold underline">
        Añadir widget de pedidos
      </a>
    </div>
  )
  if (loading)
    return <div className="min-h-screen grid place-items-center text-emerald-900">Abriendo Pedidos…</div>
  if (!board)
    return (
      <main className="min-h-screen p-4 grid place-items-center bg-[#eef2ee] text-slate-900">
        <section className="max-w-sm w-full rounded-3xl p-6 bg-white shadow-sm">
          <img src="/equipo192.png" alt="" className="rounded-2xl w-14 mb-4" />
          <h1 className="text-2xl tracking-tight font-bold">Pedidos</h1>
          <p className="text-sm text-slate-500 mt-1">Acceso para cocina y salón</p>
          <form onSubmit={login} className="mt-6 space-y-4 text-sm font-medium">
            <label className="block">
              Enlace del restaurante
              <input
                className={input}
                required
                autoComplete="username"
                value={uuid(invite) ? location.origin + '/equipo#' + invite : invite}
                onChange={(e) => I(e.target.value)}
                placeholder="Pegá el enlace de WhatsApp"
              />
            </label>
            <label className="block">
              Contraseña
              <input
                className={input}
                required
                type="password"
                autoComplete="current-password"
                placeholder="Ingresá tu contraseña"
                value={password}
                onChange={(e) => P(e.target.value)}
              />
            </label>
            {error && (
              <p role="alert" className="text-red-700">
                {error}
              </p>
            )}
            <button disabled={busy} className={btn + ' w-full bg-[#153329] text-white'}>
              Entrar a Pedidos <ChevronRight size={16} />
            </button>
          </form>
          <div className="mt-5 border-t pt-4">{guide}</div>
        </section>
      </main>
    )
  const matches = (p, v) => (v === 'Activos' ? p.estado !== 'ENTREGADO' : p.estado === v)
  const items = board.orders.filter((p) => matches(p, view))
  if (view !== 'ENTREGADO') items.reverse()
  return (
    <main className="min-h-screen bg-[#f3f5f2] text-slate-900 pb-28">
      <header className="bg-[#153329] text-white px-4 py-4">
        <div className="max-w-6xl mx-auto flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <p className="text-xs text-emerald-100 truncate">
              {board.shop} · {board.who} · {board.shift}
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">Pedidos</h1>
          </div>
          <button aria-label="Actualizar" onClick={() => load()} className="p-3">
            <RefreshCw size={18} />
          </button>
          <button
            aria-label="Opciones de equipo"
            onClick={() => S(!prefs)}
            className="p-3 rounded-xl bg-white/10"
          >
            <Settings2 size={20} />
          </button>
        </div>
      </header>
      <div className="max-w-6xl mx-auto px-3">
        {prefs && (
          <section className="bg-white rounded-2xl p-4 space-y-4 my-3 border">
            <div className="flex gap-2 flex-wrap">
              <button className={btn} onClick={() => task(push)} disabled={busy}>
                <Bell size={16} />
                {board.notifications ? 'Desactivar avisos' : 'Activar avisos'}
              </button>
              <button className={btn} onClick={() => W(!awake)}>
                {awake ? 'Permitir bloqueo' : 'Mantener pantalla encendida'}
              </button>
              <button className={btn + ' text-red-800'} disabled={busy} onClick={() => task(out)}>
                <LogOut size={16} />
                Salir
              </button>
            </div>
            {guide}
          </section>
        )}
        <div className="flex justify-between items-center gap-1 min-h-14">
          <span className={'text-xs font-medium ' + (online ? 'text-emerald-800' : 'text-red-700')}>
            {online ? '● En línea' : 'Sin conexión · Última vista'} · {hora(board.time)}
          </span>
          {!board.notifications && !prefs && (
            <button
              onClick={() => task(push)}
              className="text-xs p-2 flex gap-1 items-center font-semibold text-orange-800"
              disabled={busy}
            >
              <Bell size={15} />
              Activar avisos
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
        <nav className="flex gap-2 flex-wrap mb-4">
          {['Activos', ...pasos].map((v) => (
            <button
              aria-pressed={view === v}
              key={v}
              onClick={() => V(v)}
              className={
                'rounded-full py-2 px-3 text-sm font-medium border ' +
                (view === v ? 'bg-[#153329] text-white border-transparent' : 'bg-white text-slate-700')
              }
            >
              {{ NUEVO: 'Nuevos', PREPARANDO: 'En preparación', LISTO: 'Listos', ENTREGADO: 'Entregados' }[
                v
              ] || v}{' '}
              · {board.orders.filter((p) => matches(p, v)).length}
            </button>
          ))}
        </nav>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((p) => (
            <article
              key={p.id}
              className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col gap-3 shadow-sm min-w-0"
            >
              <div className="flex flex-wrap gap-2 items-center justify-between">
                <span className={'rounded-lg text-xs font-semibold px-2 py-1 ' + style[p.estado]}>
                  {etiquetas[p.estado]}
                </span>
                <span className="inline-flex gap-1 items-center text-xs text-slate-500">
                  <Clock3 size={14} />
                  {hora(p.creado)} · #{p.id.slice(0, 6)}
                </span>
              </div>
              <h2 className="text-lg font-semibold leading-tight break-words">
                {p.mesa ? 'Mesa ' + p.mesa : p.tipo === 'DELIVERY' ? 'Delivery' : 'Mostrador'}
                {p.nombre ? ' · ' + p.nombre : ''}
              </h2>
              <ul className="border-t pt-2 space-y-1 flex-1">
                {p.items.map((x, i) => (
                  <li key={i} className="break-words">
                    {x}
                  </li>
                ))}
              </ul>
              {p.notas && (
                <p className="text-sm bg-orange-50 rounded-lg p-2 text-orange-900 break-words">{p.notas}</p>
              )}
              {siguiente[p.estado] && (
                <button
                  className={btn + ' bg-[#153329] text-white w-full'}
                  disabled={busy || !online}
                  onClick={() => task(() => cambiar(null, p, pasos[pasos.indexOf(p.estado) + 1]))}
                >
                  {siguiente[p.estado]}
                  <ChevronRight size={17} />
                </button>
              )}
            </article>
          ))}
        </div>
        {!items.length && (
          <div className="text-center py-20 text-slate-500">
            <ChefHat className="mx-auto mb-2" size={30} />
            Sin pedidos en esta vista
          </div>
        )}
      </div>
      <ReporteVoz equipo={cambiar} />
    </main>
  )
}
