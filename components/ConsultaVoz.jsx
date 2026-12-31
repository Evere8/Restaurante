'use client'
import { usePathname, useRouter } from 'next/navigation'
import { CobrarVoz, VistaGrafico, DetalleCobros, editCharts } from './TableroVoz'
import { cashQuery, chartQuery, routeFor, canAdvance, statusQuery } from '@/lib/vozTablero.mjs'
import { createPortal, flushSync } from 'react-dom'
import { createContext, useContext, useState, useRef, useEffect } from 'react'
import { Mic, Square, AudioLines, Send, Loader2, ChevronRight, X } from 'lucide-react'
import { FacturasVoz } from './OperacionesVoz'
import { voiceRights, voiceIntent, orderDraft, reportQuery } from '@/lib/accionesVoz.mjs'
import { useAuth } from '@/contexts/AuthContext'
import { salon } from '@/lib/salon.mjs'
import { localDay, display, menuQuery, normalize } from '@/lib/voz.mjs'
import { useCurrency } from '@/contexts/CurrencyContext'

import { DesignReview } from './DisenoVoz'
import { clearSpeech, designIntent, followUp, ownerAI, wave64 } from '@/lib/asistente.mjs'
import { clean } from '@/lib/accionesVoz.mjs'
import { iniciarCaptura, prepararMuestras } from '@/lib/capturaVoz.mjs'

// No se persisten grabaciones, nombres ni consultas. Solo se recuerda el motor preferido.
let unavailableUntil = 0
function InputVoz({
  local,
  designer,
  equipo,
  mic,
  admin = false,
  rights,
  query,
  onResult,
  onClear,
  date,
  setDate,
}) {
  const [engine, choose] = useState(() => {
    if (!admin && !equipo) return 'auto'
    try {
      const mode = window.localStorage.getItem('voz-modo-v2')
      return ['local', 'preciso', 'auto'].includes(mode) ? mode : 'cloud'
    } catch {
      return 'cloud'
    }
  })
  const [notice, info] = useState('')
  const [heard, setHeard] = useState('')
  const ctrl = useRef(null)
  const manual = useRef(false)
  const [input, setInput] = useState(''),
    [stage, setStage] = useState(''),
    [error, setError] = useState(''),
    [seconds, setSeconds] = useState(0),
    [level, setLevel] = useState(0),
    [retry, setRetry] = useState(null),
    [expired, setExpired] = useState(false)
  const picker = useRef(null),
    capture = useRef(null),
    worker = useRef(null),
    timer = useRef(null),
    sequence = useRef(0)
  const hints = equipo
    ? []
    : admin
      ? rights.report
        ? [
            'Ventas de ayer',
            'Productos de hoy',
            'Pagos de esta semana',
            'Compará hoy con ayer',
            'Ganancias por mes',
            'Detalle de cobros de hoy',
          ]
        : []
      : ['Más vendidos', 'Más económicos', 'Promociones']
  const busy = !!stage,
    listening = stage === 'fast' || stage === 'local'
  function dispose() {
    sequence.current++
    ctrl.current?.abort()
    capture.current?.cancel()
    capture.current = null
    clearTimeout(timer.current)
    worker.current?.terminate()
    worker.current = null
  }
  useEffect(() => () => dispose(), [])
  function cancel() {
    dispose()
    setStage('')
    setError('')
    setRetry(null)
    setInput('')
    setHeard('')
  }
  async function ask(value, spoken = false) {
    const text = spoken ? clearSpeech(value) : value.trim()
    if (spoken) setHeard(text)
    if (!text) return
    const seq = ++sequence.current
    setInput(text)
    setStage('Buscando…')
    setError('')
    setExpired(false)
    setRetry(null)
    onClear()
    try {
      const data = await query(text, {
        cloud: engine === 'cloud' && !manual.current && Date.now() >= unavailableUntil,
        spoken,
      })
      if (seq === sequence.current) onResult(data)
    } catch (e) {
      if (seq === sequence.current) {
        setExpired(e.status === 401)
        setError(e.status === 401 ? 'La sesión de reportes venció. Volvé a ingresar al sistema.' : e.message)
      }
    } finally {
      if (seq === sequence.current) setStage('')
    }
  }
  function start(forceLocal = false) {
    if (listening) {
      capture.current?.send()
      return
    }
    if (busy || capture.current) return
    const seq = ++sequence.current
    setInput('')
    setError('')
    setExpired(false)
    setRetry(null)
    setLevel(0)
    setSeconds(0)
    setStage('Solicitando permiso para usar el micrófono…')
    onClear()
    // Registrar la captura antes de procesar callbacks sincrónicos del dispositivo.
    manual.current = forceLocal
    const cloud = !forceLocal && engine === 'cloud' && Date.now() >= unavailableUntil
    info(
      engine === 'cloud' && !cloud && !forceLocal
        ? 'IA no disponible temporalmente. Usando reconocimiento en el dispositivo.'
        : '',
    )
    setHeard('')
    const c = iniciarCaptura({
      local: forceLocal || engine !== 'auto',
      cloud,
      onReady: (mode) => {
        if (seq === sequence.current) setStage(mode === 'sending' ? 'Procesando la grabación…' : mode)
      },
      onLevel: (l, s) => {
        if (seq === sequence.current) {
          setLevel(l)
          setSeconds(s)
        }
      },
      onText: (text, final) => {
        if (seq !== sequence.current) return
        if (!final) setInput(text)
        else {
          capture.current = null
          ask(text, true)
        }
      },
      onAudio: (audio) => {
        if (seq === sequence.current) {
          capture.current = null
          transcribe(audio)
        }
      },
      onError: (message) => {
        if (seq === sequence.current) {
          sequence.current++
          capture.current = null
          setStage('')
          setError(message)
        }
      },
    })
    if (seq === sequence.current) capture.current = c
  }
  function file(e) {
    const audio = e.target.files?.[0]
    e.target.value = ''
    if (audio && !busy) {
      manual.current = false
      info('')
      transcribe(audio)
    }
  }
  async function transcribe(audio) {
    const seq = ++sequence.current
    setError('')
    setExpired(false)
    setInput('')
    setRetry(null)
    onClear()
    setStage('Preparando audio…')
    function fail(message, again = false) {
      if (seq !== sequence.current) return
      dispose()
      setStage('')
      setError(message)
      if (again) setRetry(audio)
    }
    const watch = () => {
      clearTimeout(timer.current)
      timer.current = setTimeout(
        () =>
          fail(
            'La transcripción tardó demasiado. Revisá tu conexión y reintentá con la misma grabación.',
            true,
          ),
        180000,
      )
    }
    watch()
    let samples
    try {
      if (!audio.size || audio.size > 8000000)
        throw new Error('Elegí un audio de hasta 8 MB que tenga contenido.')
      const decoder = new OfflineAudioContext(1, 1, 16000)
      const buffer = await decoder.decodeAudioData(await audio.arrayBuffer())
      if (seq !== sequence.current) return
      samples = prepararMuestras(
        Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)),
      )
    } catch (e) {
      return fail(
        e.name === 'Error' ? e.message : 'El navegador no pudo leer ese formato. Probá con MP3 o WAV.',
      )
    }
    if ((admin || equipo) && engine === 'cloud' && !manual.current && Date.now() >= unavailableUntil) {
      setStage('Transcribiendo con IA…')
      const controller = new AbortController()
      ctrl.current = controller
      const timeout = setTimeout(() => controller.abort(), 19500)
      try {
        const r = await fetch(equipo ? '/api/equipo' : '/api/salon', {
          method: 'POST',
          cache: 'no-store',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ local, action: 'listen', audio: wave64(samples) }),
        })
        const d = await r.json().catch(() => ({}))
        if (seq !== sequence.current) return
        if (r.ok && d.text) {
          clearTimeout(timer.current)
          info('Transcripción con IA')
          return ask(d.text, true)
        }
        if (equipo && [401, 403].includes(r.status)) return fail(d.error || 'Comprobá tu turno.')
        if ([402, 403, 503].includes(r.status)) unavailableUntil = Date.now() + 120000
        info(
          r.status === 503 && d.error?.startsWith('Modo local')
            ? d.error
            : 'Usando el reconocimiento local de respaldo.',
        )
      } catch {
        if (seq !== sequence.current) return
        info('Sin conexión con la IA. Usando reconocimiento local.')
      } finally {
        clearTimeout(timeout)
      }
    }
    try {
      setStage('Preparando el reconocimiento local…')
      const model = engine === 'preciso' ? 'preciso' : 'base'
      const w = worker.current ?? new Worker('/salon-voz.js?v=5&modelo=' + model, { type: 'module' })
      worker.current = w
      const offline =
        'No se pudo cargar el reconocimiento local. Verificá Internet y reintentá con este audio.'
      w.onerror = () => fail(offline, true)
      w.onmessage = ({ data }) => {
        if (seq !== sequence.current) return
        if (data.status) {
          watch()
          setStage(data.status)
          return
        }
        clearTimeout(timer.current)
        if (data.text) ask(data.text, true)
        else if (data.error === 'empty')
          fail('No detecté palabras claras. Acercate al micrófono y repetí la pregunta.')
        else
          fail(
            data.error === 'decode'
              ? 'El dispositivo no pudo transcribir el audio. Cerrá otras pestañas y reintentá.'
              : offline,
            true,
          )
      }
      w.postMessage(samples, [samples.buffer])
    } catch {
      fail('No se pudo iniciar el reconocimiento en este navegador. Reintentá con el audio guardado.', true)
    }
  }
  return (
    <div className="space-y-2">
      <form
        className="flex gap-2 items-center"
        onSubmit={(e) => {
          e.preventDefault()
          if (listening) capture.current?.send()
          else if (!busy) ask(input)
        }}
      >
        <button
          type="button"
          ref={mic}
          aria-label={listening ? 'Finalizar y enviar audio' : 'Consultar por voz'}
          title={listening ? 'Finalizar y enviar audio' : 'Consultar por voz'}
          disabled={busy && !listening}
          onClick={() => start()}
          className={
            'flex shrink-0 items-center justify-center rounded-full h-11 w-11 text-white disabled:opacity-60 ' +
            (listening ? 'bg-red-600' : 'bg-orange-600 hover:bg-orange-700')
          }
        >
          {listening ? <Square size={17} fill="currentColor" /> : <Mic size={21} />}
        </button>
        <div className="flex flex-1 min-w-0 bg-gray-50 border rounded-xl overflow-hidden">
          <input
            className="min-w-0 bg-transparent px-3 py-2 flex-1 text-base text-gray-900"
            aria-label={equipo ? 'Cambiar estado' : admin ? 'Consulta de reportes' : 'Consulta de la carta'}
            value={input}
            maxLength={admin ? 360 : 180}
            placeholder={
              listening
                ? 'Hablá ahora…'
                : admin
                  ? rights.report
                    ? 'Ventas, productos o facturas'
                    : rights.order
                      ? 'Pedido con un café para Ana'
                      : 'Factura de Ana'
                  : equipo
                    ? 'Listo el pedido de José, mesa dos'
                    : 'Preguntá por un plato'
            }
            disabled={busy}
            onChange={(e) => setInput(e.target.value)}
          />
          {input && !busy && (
            <button
              type="button"
              className="px-2 text-gray-500"
              onClick={() => {
                cancel()
                onClear()
              }}
              aria-label="Borrar consulta"
            >
              <X size={16} />
            </button>
          )}
          <button
            type="submit"
            className="h-11 w-11 shrink-0 grid place-items-center text-orange-700 disabled:text-gray-400"
            disabled={!listening && (busy || !input.trim())}
            aria-label={listening ? 'Enviar grabación' : 'Consultar'}
          >
            {busy && !listening ? <Loader2 className="animate-spin" size={18} /> : <Send size={18} />}
          </button>
        </div>
      </form>
      {listening ? (
        <div className="rounded-xl bg-orange-50 border border-orange-100 p-3 space-y-2">
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-red-800 tabular-nums flex items-center gap-1.5">
              <span className="h-2 w-2 bg-red-600 rounded-full animate-pulse" />
              0:{String(seconds).padStart(2, '0')}
            </span>
            <div
              className="h-2 flex-1 rounded-full bg-orange-100 overflow-hidden"
              role="meter"
              aria-label="Nivel del micrófono"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(level * 100)}
            >
              <div
                className="h-full rounded-full bg-orange-600 transition-all duration-100"
                style={{ width: Math.round(level * 100) + '%' }}
              />
            </div>
            <span className="text-xs text-slate-600">30 s máx.</span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p
              className="text-sm basis-full sm:basis-auto sm:flex-1 min-w-[140px] text-slate-800"
              role="status"
            >
              {stage === 'local' ? 'Grabando en este dispositivo…' : 'Escuchando…'} Al terminar, hacé una
              pausa o enviá el audio.
            </p>
            <button type="button" onClick={cancel} className="py-2 px-2 text-xs text-slate-700 underline">
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => capture.current?.send()}
              className="inline-flex items-center gap-2 bg-orange-700 rounded-lg px-3 py-2.5 font-medium text-sm text-white"
            >
              <Send size={15} />
              Enviar audio
            </button>
          </div>
        </div>
      ) : busy ? (
        <div className="space-y-1 rounded-lg bg-slate-50 px-3 py-2">
          <div className="flex items-center gap-2 text-sm text-slate-800">
            <span className="flex-1" role="status">
              {stage}
            </span>
            <button onClick={cancel} type="button" className="text-xs underline p-2">
              Cancelar
            </button>
          </div>
          {/local|Descargando/.test(stage) && (
            <div className="text-xs text-slate-600">
              El primer uso descarga el modelo de voz. Te recomendamos Wi-Fi.
            </div>
          )}
        </div>
      ) : null}
      {(admin || equipo) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <label className="flex items-center gap-2">
            Motor de voz
            <select
              value={engine}
              disabled={busy && !listening}
              className="rounded-lg border px-2 py-1.5 bg-white"
              onChange={(e) => {
                const value = e.target.value
                if (listening) cancel()
                worker.current?.terminate()
                worker.current = null
                choose(value)
                manual.current = false
                unavailableUntil = 0
                info('')
                try {
                  localStorage.setItem('voz-modo-v2', value)
                } catch {}
              }}
            >
              <option value="cloud">IA + respaldo local</option>
              <option value="local">Local · Liviano</option>
              <option value="preciso">Local · Alta precisión</option>
              <option value="auto">Navegador · Rápido</option>
            </select>
          </label>
          {engine === 'preciso' && <span>La primera descarga es grande. Recomendamos Wi-Fi.</span>}
          {engine === 'cloud' && <span>{notice || 'Audio y consultas con OpenAI vía Vercel'}</span>}
        </div>
      )}
      {heard && !busy && heard !== input && (
        <p className="text-xs text-slate-500">Dictado anterior · {heard}</p>
      )}
      {error && (
        <div className="p-3 bg-amber-50 rounded-lg text-sm text-amber-950">
          <p role="alert">{error}</p>
          {retry && (
            <div className="flex gap-3 flex-wrap mt-1">
              <button
                type="button"
                onClick={() => transcribe(retry)}
                className="font-semibold underline py-1"
              >
                Reintentar con este audio
              </button>
              <button type="button" onClick={cancel} className="underline py-1">
                Descartar audio
              </button>
            </div>
          )}
          {expired && (
            <a className="font-semibold underline" href="/login">
              Iniciar sesión
            </a>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {admin && rights.report && (
          <div className="flex items-center gap-1">
            <input
              type="date"
              className="border bg-white rounded-lg p-1.5 text-sm"
              aria-label="Día del reporte por voz"
              value={date}
              disabled={busy}
              onChange={(e) => setDate(e.target.value)}
            />
            <button
              className="text-xs text-orange-800 px-2 py-2 underline"
              type="button"
              disabled={busy || !date}
              onClick={() => ask(date)}
            >
              Ver día
            </button>
          </div>
        )}
        {hints.map((x) => (
          <button
            key={x}
            disabled={busy}
            onClick={() => ask(x)}
            type="button"
            className="rounded-full px-3 py-2 bg-orange-50 text-orange-900 text-xs font-medium hover:bg-orange-100"
          >
            {x}
          </button>
        ))}
        {admin &&
          [
            ...(designer ? [['Nueva sección', 'Creame una sección de ']] : []),
            ...(designer && rights.order ? [['Promoción semanal', 'Creame una promoción del ']] : []),
            ...(rights.order ? [['Armar pedido', 'Creame un pedido con ']] : []),
            ...(rights.cash
              ? [
                  ['Buscar factura', 'Factura de '],
                  ['Cobrar', 'Cobrá la mesa '],
                ]
              : []),
          ].map(([title, text]) => (
            <button
              key={title}
              type="button"
              disabled={busy}
              className="text-xs rounded-full border px-3 py-2 text-slate-700 hover:bg-slate-50"
              onClick={(e) => {
                setInput(text)
                setError('')
                setRetry(null)
                onClear()
                e.currentTarget
                  .closest('.space-y-2')
                  ?.querySelector('input[type=text], input:not([type])')
                  ?.focus()
              }}
            >
              {title}
            </button>
          ))}
        <input
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.oga,.opus,.webm,.aac"
          hidden
          ref={picker}
          onChange={file}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => picker.current?.click()}
          title="Hasta 30 segundos y 8 MB"
          className="flex items-center gap-1 p-2 text-xs text-slate-600"
        >
          <AudioLines size={16} /> Adjuntar audio
        </button>
        {error && !expired && (
          <button
            type="button"
            disabled={busy}
            onClick={() => start(true)}
            className="flex gap-1 items-center underline text-xs px-2 text-slate-700"
          >
            Grabar en este dispositivo
          </button>
        )}
      </div>
    </div>
  )
}

export function MenuVoz({ local, products, discount, open, format }) {
  const [answer, setAnswer] = useState(null)
  async function query(value) {
    const rank = /vend|popula|pedid|favorit|recomenda|mas piden|mas sale/.test(normalize(value))
      ? await salon('ranking', { local })
      : []
    const options = products.map((p) => {
      const offer = discount(p)
      return { ...p, offer, enOferta: !!offer }
    })
    return menuQuery(value, options, rank, (p) => Number(p.offer?.precioFinal ?? p.precio_base))
  }
  return (
    <section className="bg-white text-gray-900 px-4 py-3 border-b">
      <h2 className="font-semibold mb-2">Consultá la carta</h2>
      <InputVoz query={query} onResult={setAnswer} onClear={() => setAnswer(null)} />
      {answer && (
        <div className="pt-3" aria-live="polite">
          <p className="text-sm font-medium text-slate-600 mb-1">{answer.message}</p>
          {answer.list.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => open(p)}
              className="w-full flex items-center py-2 gap-2 text-sm text-left border-t hover:bg-orange-50"
            >
              {p.img_url && <img className="h-10 w-10 object-cover rounded-lg" alt="" src={p.img_url} />}
              <span className="flex-1 min-w-0 break-words">
                {p.nombre}
                {p.offer?.tipo === '2x1' ? ' · 2x1' : ''}
                {p.ilustrativa && p.img_url && (
                  <small className="block text-stone-600">Imagen meramente ilustrativa</small>
                )}
              </span>
              <b>{format(p.offer?.precioFinal ?? p.precio_base)}</b>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
function Bars({ title, values, money }) {
  const max = Math.max(1, ...values.map((v) => v[1]))
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
      {values.map(([label, v]) => (
        <div key={label}>
          <div className="flex justify-between gap-2 text-xs text-slate-700">
            <span className="break-words min-w-0">{label.replaceAll('_', ' ')}</span>
            <span className="shrink-0 font-medium">{money ? money(v) : v + ' uds.'}</span>
          </div>
          <div className="mt-1 h-2 rounded bg-slate-100">
            <div
              className={'h-full rounded ' + (money ? 'bg-orange-500' : 'bg-teal-600')}
              style={{ width: (100 * v) / max + '%' }}
            />
          </div>
        </div>
      ))}
    </section>
  )
}
const positionKey = 'crm.voice.position.v1'
const bound = (v, max) => Math.min(max, Math.max(0, v))
function bounds() {
  const v = window.visualViewport
  return {
    w: Math.max(1, (v?.width || window.innerWidth) - 76),
    h: Math.max(1, (v?.height || window.innerHeight) - 76),
  }
}
export function ReporteVoz({ local, refresh, equipo }) {
  const { user } = useAuth()
  const rights = voiceRights(user)
  const [pos, position] = useState(null)
  const [open, toggle] = useState(false)
  const floating = useRef(null),
    mic = useRef(null),
    gesture = useRef(null),
    dragged = useRef(false)
  useEffect(() => {
    function restore() {
      const { w, h } = bounds()
      let saved = null
      try {
        saved = JSON.parse(localStorage.getItem(positionKey))
      } catch {}
      const ok = Array.isArray(saved) && saved.length === 2 && saved.every(Number.isFinite)
      position({ x: bound(ok ? saved[0] * w : w - 12, w), y: bound(ok ? saved[1] * h : h - 30, h) })
    }
    restore()
    window.addEventListener('resize', restore)
    window.visualViewport?.addEventListener('resize', restore)
    return () => {
      window.removeEventListener('resize', restore)
      window.visualViewport?.removeEventListener('resize', restore)
    }
  }, [])
  function move(x, y, persist) {
    const { w, h } = bounds()
    const next = { x: bound(x, w), y: bound(y, h) }
    position(next)
    if (persist)
      try {
        localStorage.setItem(positionKey, JSON.stringify([next.x / w, next.y / h]))
      } catch {}
  }
  function pointer(e, finish) {
    const start = gesture.current
    if (!start || start.id !== e.pointerId) return
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y
    if (Math.hypot(dx, dy) > 6) dragged.current = true
    if (dragged.current) move(start.left + dx, start.top + dy, finish)
    if (finish) gesture.current = null
  }
  function show(e) {
    if (dragged.current && e.detail !== 0) {
      dragged.current = false
      return
    }
    dragged.current = false
    // Conservar el gesto del usuario para el permiso del micrófono en móviles.
    flushSync(() => toggle(true))
    mic.current?.focus({ preventScroll: true })
    mic.current?.click()
  }
  function dismiss() {
    toggle(false)
    requestAnimationFrame(() => floating.current?.focus({ preventScroll: true }))
  }
  if (!pos || (!equipo && !rights.order && !rights.report && !rights.cash && !canAdvance(user))) return null
  return createPortal(
    open ? (
      <div
        className="fixed z-50 inset-0 flex items-end justify-center sm:justify-end p-2 sm:p-5 bg-black/20"
        onClick={(e) => {
          if (e.target === e.currentTarget) dismiss()
        }}
      >
        <VoicePanel
          key={local || 'turno'}
          equipo={equipo}
          local={local}
          refresh={refresh}
          mic={mic}
          dismiss={dismiss}
        />
      </div>
    ) : (
      <button
        type="button"
        ref={floating}
        aria-label="Abrir asistente de voz"
        aria-haspopup="dialog"
        title="Tocá para hablar · Arrastrá para mover"
        style={{
          left: pos.x + 10,
          top: pos.y + 10,
          WebkitTouchCallout: 'none',
          WebkitTapHighlightColor: 'transparent',
        }}
        className="fixed z-40 w-14 h-14 flex items-center justify-center touch-none select-none rounded-full bg-orange-600 hover:bg-orange-700 border-2 border-white text-white shadow-lg shadow-orange-950/30 cursor-grab active:cursor-grabbing focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          dragged.current = false
          gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: pos.x, top: pos.y }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => pointer(e, false)}
        onPointerUp={(e) => pointer(e, true)}
        onPointerCancel={() => {
          gesture.current = null
          dragged.current = false
        }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]
          if (!dir) return
          e.preventDefault()
          move(pos.x + dir[0] * 24, pos.y + dir[1] * 24, true)
        }}
        onClick={show}
      >
        <Mic size={25} aria-hidden="true" className="pointer-events-none" />
      </button>
    ),
    document.body,
  )
}

// El dictado viaja solo en memoria hasta que Pedidos lo toma, incluso desde otra pantalla.
const PedidoDictado = createContext(null)
export const usePedidoDictado = () => useContext(PedidoDictado)
export function PedidoDictadoProvider({ children }) {
  const [pending, setPending] = useState(null)
  const { user, restaurant } = useAuth()
  useEffect(() => {
    if (!pending) return
    if (pending.userId !== user?.id || pending.local !== restaurant?.id) {
      setPending(null)
      return
    }
    const timer = setTimeout(() => setPending(null), 60000)
    return () => clearTimeout(timer)
  }, [pending, user?.id, restaurant?.id])
  return <PedidoDictado.Provider value={{ pending, setPending }}>{children}</PedidoDictado.Provider>
}

function VoicePanel({ equipo, local, refresh, mic, dismiss }) {
  const { user } = useAuth()
  const rights = voiceRights(user)
  const { formatCurrency } = useCurrency()
  const [data, setData] = useState(null)
  const [date, setDate] = useState(localDay())
  const [view, setView] = useState('ventas')
  const router = useRouter()
  const pathname = usePathname()
  const { setPending } = usePedidoDictado()
  const previousRead = useRef(null)
  async function design(spec, input, cloud) {
    if (!ownerAI(user)) throw Error('Solo el dueño puede modificar el diseño o crear promociones.')
    const key = crypto.randomUUID()
    if (spec.type === 'promo') {
      if (!rights.order || user.permisos?.menu === false) throw Error('Necesitás permisos de Menú y Pedidos.')
      const { menu } = await salon('voiceMenu', { local })
      const names = menu.filter((p) => (' ' + clean(input) + ' ').includes(' ' + clean(p.nombre) + ' '))
      return { kind: 'design', spec: { ...spec, id: names.length === 1 ? names[0].id : '' }, key, menu }
    }
    if (spec.type === 'module' && cloud) {
      try {
        const answer = await salon('understand', { local, input })
        if (answer.module) spec = answer.module
      } catch {}
    }
    const { revision, undo } = await salon('myDesign', { local })
    if (spec.type === 'undo' && !undo) throw Error('No hay una personalización anterior para restaurar.')
    return { kind: 'design', spec, key, revision }
  }
  async function query(text, options = {}) {
    const input = followUp(text, previousRead.current)
    const spec = designIntent(input)
    if (spec) return design(spec, input, options.cloud)
    const answer = async () => {
      const s = clean(input)
      if (
        !options.cloud ||
        /^(no|nunca)\b|\b(cobrar|cobra|anular|borrar|cancelar|pagado|eliminar|entregar|entregado|termine|iniciar|editar|cambiar)\b/.test(
          s,
        )
      )
        return null
      const a = await salon('understand', { local, input, previous: previousRead.current?.input || '' })
      if (a.question) throw Error(a.question)
      if (a.query && !routeFor(a.query) && !statusQuery(a.query) && !cashQuery(a.query)) {
        const chart = chartQuery(a.query)
        if (chart && chart.mode !== 'preview') return null
        return { ...(await interpret(a.query)), interpreted: a.query, input: a.query }
      }
      return null
    }
    let result
    try {
      result = await interpret(input)
    } catch (e) {
      if (
        e.status ||
        statusQuery(input) ||
        cashQuery(input) ||
        /\b(pedido|comanda|orden)\b/.test(clean(input))
      )
        throw e
      result = await answer()
      if (!result) throw e
    }
    if (
      ['report', 'invoice', 'chart'].includes(result.kind) &&
      !['undo', 'remove'].includes(result.chart?.mode)
    ) {
      const value = result.input || input
      previousRead.current = {
        kind: result.kind,
        input: value,
        name: result.name,
        metric: result.chart?.metric,
        product: result.chart?.product,
      }
      if (input !== text && !result.interpreted) result.interpreted = input
    }
    return result
  }
  async function interpret(input) {
    const path = routeFor(input)
    if (path) {
      const permission = path === '/pagos' ? 'configuracion' : path.slice(1)
      if (user?.permisos?.[permission] === false) throw Error('Tu perfil no tiene acceso a esa pantalla.')
      return { kind: 'route', path }
    }
    if (cashQuery(input)) {
      if (!rights.cash) throw Error('Necesitás permiso de caja para cobrar.')
      return { kind: 'cash', ...(await salon('voicePending', { local, query: input })) }
    }
    if (statusQuery(input)) {
      if (!canAdvance(user)) throw Error('Tu perfil no puede cambiar pedidos.')
      return { kind: 'status', ...(await salon('voiceStatus', { local, query: input })) }
    }
    const chart = chartQuery(input)
    if (chart) {
      if (!rights.report) throw Error('Tu perfil no tiene acceso a reportes.')
      if (['undo', 'remove'].includes(chart.mode)) return { kind: 'chart', chart }
      return { kind: 'chart', chart, ...(await salon('chart', { local, chart })) }
    }
    const kind = voiceIntent(input)
    if (kind === 'order') {
      if (!rights.order) throw Error('Tu perfil no tiene permiso para tomar pedidos.')
      const { menu, promos } = await salon('voiceMenu', { local })
      if (!menu.length) throw Error('No hay productos disponibles en la carta.')
      const draft = orderDraft(input, menu)
      if (!rights.cash) draft.method = ''
      return { kind, draft, input, menu, promos, cash: rights.cash, key: crypto.randomUUID() }
    }
    if (kind === 'invoice') {
      if (!rights.cash) throw Error('Necesitás permiso de caja para consultar facturas.')
      return { kind, input, ...(await salon('voiceInvoices', { local, query: input })) }
    }
    if (!rights.report)
      throw Error('Podés pedir un pedido nuevo o consultar las funciones habilitadas para tu perfil.')
    const range = reportQuery(input)
    range.details = /detalle|desglos|movimientos|listado|cobros/.test(normalize(input))
    if (range.details && range.type === 'ventas') range.type = 'medios'
    const [result, previous] = await Promise.all([
      salon('report', { local, ...range }),
      range.compare ? salon('report', { local, ...range, ...range.compare }) : null,
    ])
    return { kind, ...range, ...result, previous }
  }
  function receive(data) {
    if (data.kind === 'order') {
      setPending({ ...data, local, userId: user.id })
      dismiss()
      if (pathname !== '/pedidos') router.push('/pedidos')
      return
    }
    if (data.kind === 'route') {
      dismiss()
      router.push(data.path)
      return
    }
    if (data.kind === 'status') refresh?.()
    if (data.kind === 'chart' && data.chart.mode !== 'preview')
      data.status = editCharts(local, user, data.chart)
    if (data.kind === 'report') {
      setView(data.type)
      setDate(data.start)
    }
    setData(data)
  }
  if (!equipo && !rights.order && !rights.report && !rights.cash && !canAdvance(user)) return null
  const close = () => setData(null)
  const fmt = formatCurrency
  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label="Asistente de voz"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && data?.kind !== 'order') dismiss()
      }}
      className="rounded-2xl w-full sm:max-w-[560px] max-h-[min(90dvh,860px)] bg-white overflow-y-auto overscroll-contain text-gray-900 shadow-2xl px-4 sm:px-5 pb-4"
    >
      <div className="sticky top-0 bg-white z-10 flex items-center justify-between gap-2 pt-4 pb-3 mb-3 border-b">
        <div>
          <h2 className="font-semibold text-lg">Asistente de voz</h2>
          <span className="text-xs text-slate-500">
            {equipo
              ? 'Decí “Empecé”, “Ya terminé” o “Entregado” con el nombre y la mesa.'
              : [
                  rights.report && 'Reportes y gráficos',
                  rights.cash && 'Caja y facturas',
                  (rights.order || canAdvance(user)) && 'Pedidos',
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </span>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Cerrar asistente"
          className="rounded-full p-2.5 bg-slate-100 hover:bg-slate-200"
        >
          <X size={18} />
        </button>
      </div>
      <InputVoz
        local={local}
        designer={!equipo && ownerAI(user)}
        admin={!equipo}
        equipo={!!equipo}
        rights={rights}
        mic={mic}
        date={date}
        setDate={setDate}
        query={equipo || query}
        onResult={
          equipo
            ? (r) => {
                if (r.choices) setData(r)
                else dismiss()
              }
            : receive
        }
        onClear={() => setData(null)}
      />
      {data?.interpreted && (
        <p role="status" className="mt-2 text-sm text-slate-600">
          Interpreté «{data.interpreted}»
        </p>
      )}
      {data?.kind === 'design' && (
        <DesignReview key={data.key} data={data} user={user} local={local} close={close} />
      )}
      {equipo && data?.choices && (
        <div className="pt-2 text-sm">
          <p className="font-semibold">
            {data.choices.length
              ? 'Elegí cuál marcar como ' + data.destino.toLowerCase()
              : 'No hay pedidos pendientes que coincidan.'}
          </p>
          {data.choices.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={data.busy}
              className="border rounded-lg mt-2 p-3 block text-left w-full"
              onClick={async () => {
                setData({ ...data, busy: true })
                try {
                  await equipo(null, p, data.destino)
                  dismiss()
                } catch (e) {
                  setData({ error: e.message, choices: [] })
                }
              }}
            >
              {p.nombre} · {p.mesa ? 'Mesa ' + p.mesa : p.tipo} · {p.items.join(', ')} · #{p.id.slice(0, 6)}
            </button>
          ))}
          {data.error && <p role="alert">{data.error}</p>}
        </div>
      )}
      {data?.kind === 'status' && (
        <p role="status" className="p-3 mt-3 bg-green-50 rounded-lg">
          {data.message}
        </p>
      )}
      {data?.kind === 'cash' && <CobrarVoz data={data} dismiss={dismiss} refresh={refresh} />}
      {data?.kind === 'chart' && <VistaGrafico local={local} user={user} data={data} />}
      {data?.kind === 'invoice' && <FacturasVoz key={data.input} local={local} data={data} close={close} />}
      {data?.kind === 'report' && (
        <div className="mt-4 border-t pt-4" aria-live="polite">
          <p className="text-sm font-medium">
            Cobros del {display(data.start)}
            {data.start !== data.end ? ' al ' + display(data.end) : ''} · Hora de Paraguay
          </p>
          {(data.name || data.method) && (
            <p className="mt-1 text-xs text-orange-800">
              {data.name ? 'Cliente · ' + data.name + ' ' : ''}
              {data.method ? 'Solo ' + data.method.toLowerCase() + ' · sin pagos mixtos' : ''}
            </p>
          )}
          {data.previous && (
            <div className="grid gap-2 sm:grid-cols-2 rounded-lg bg-orange-50 p-3 mt-3 text-sm">
              <span>
                {display(data.compare.start)}
                {data.compare.start !== data.compare.end ? ' – ' + display(data.compare.end) : ''} ·{' '}
                <b>{fmt(data.previous.total)}</b>
              </span>
              <span>
                Diferencia en ventas ·{' '}
                <b>
                  {data.total > data.previous.total ? '+' : ''}
                  {fmt(data.total - data.previous.total)}{' '}
                  {data.previous.total > 0
                    ? ' (' + ((data.total / data.previous.total - 1) * 100).toFixed(1) + '%)'
                    : ''}
                </b>
              </span>
            </div>
          )}
          {!data.tickets ? (
            <p className="mt-3 text-slate-600">Sin cobros registrados en este período.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 my-4">
                {[
                  ['Ventas netas', fmt(data.total)],
                  ['Pedidos cobrados', data.tickets],
                  ['Ticket promedio', fmt(data.total / data.tickets)],
                  ['Propinas', fmt(data.tips)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-slate-50 p-3">
                    <p className="text-xs text-slate-600">{k}</p>
                    <b className="text-base">{v}</b>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 flex-wrap mb-4">
                {[
                  ['ventas', 'Ventas'],
                  ['productos', 'Más vendidos'],
                  ['clientes', 'Clientes'],
                  ['medios', 'Medios de pago'],
                  ['propinas', 'Propinas'],
                ].map(([k, v]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setView(k)}
                    className={
                      'text-xs rounded-lg px-3 py-2 ' +
                      (view === k ? 'bg-slate-800 text-white' : 'bg-slate-100')
                    }
                  >
                    {v}
                  </button>
                ))}
              </div>
              <DetalleCobros rows={data.detail} fmt={fmt} />
              {view === 'clientes' ? (
                <Bars title="Ventas por nombre de cliente" values={data.clients} money={fmt} />
              ) : view === 'productos' ? (
                <Bars title="Productos por unidades" values={data.products} />
              ) : view === 'medios' ? (
                <Bars title="Ventas por medio de pago" values={data.methods} money={fmt} />
              ) : view === 'propinas' ? (
                <Bars
                  title={data.start === data.end ? 'Propinas por hora' : 'Propinas por fecha'}
                  values={data.tipPeriods}
                  money={fmt}
                />
              ) : (
                <div className="grid md:grid-cols-2 gap-6">
                  <Bars
                    title={data.start === data.end ? 'Ventas por hora' : 'Ventas por fecha'}
                    values={data.periods}
                    money={fmt}
                  />
                  <Bars title="Productos por unidades" values={data.products} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}

export function VozOtrasPantallas() {
  const { user, restaurant } = useAuth()
  const path = usePathname()
  if (
    !user ||
    !restaurant?.id ||
    ![
      '/stock',
      '/clientes',
      '/configuracion',
      '/configuracion-factura',
      '/cupones',
      '/kds',
      '/menu',
      '/menu-digital',
      '/pagos',
      '/panel-desarrollador',
    ].includes(path)
  )
    return null
  return <ReporteVoz key={path + restaurant.id} local={restaurant.id} />
}
