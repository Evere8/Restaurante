'use client'
import { useState, useRef, useEffect } from 'react'
import { Mic, Square, AudioLines, Send, Loader2, ChevronRight, X } from 'lucide-react'
import { salon } from '@/lib/salon.mjs'
import { localDay, parseReport, display, menuQuery, normalize } from '@/lib/voz.mjs'
import { useCurrency } from '@/contexts/CurrencyContext'

import { iniciarCaptura, prepararMuestras } from '@/lib/capturaVoz.mjs'

function InputVoz({ admin = false, query, onResult, onClear, date, setDate }) {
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
  const hints = admin
    ? ['Ventas de ayer', 'Productos de hoy', 'Pagos de esta semana']
    : ['Más vendidos', 'Más económicos', 'Promociones']
  const busy = !!stage,
    listening = stage === 'fast' || stage === 'local'
  function dispose() {
    sequence.current++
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
  }
  async function ask(value) {
    const text = value.trim()
    if (!text) return
    const seq = ++sequence.current
    setInput(text)
    setStage('Buscando…')
    setError('')
    setExpired(false)
    setRetry(null)
    onClear()
    try {
      const data = await query(text)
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
  function start(local = false) {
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
    const c = iniciarCaptura({
      local,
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
          ask(text)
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
    if (audio && !busy) transcribe(audio)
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
    try {
      setStage('Preparando el reconocimiento local…')
      const w = worker.current ?? new Worker('/salon-voz.js?v=3', { type: 'module' })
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
        if (data.text) ask(data.text)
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
            aria-label={admin ? 'Consulta de reportes' : 'Consulta de la carta'}
            value={input}
            maxLength={180}
            placeholder={
              listening ? 'Hablá ahora…' : admin ? 'Ventas del 12 de mayo' : 'Preguntá por un plato'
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
            <p className="text-sm basis-full sm:basis-auto sm:flex-1 min-w-[140px] text-slate-800" role="status">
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
        {admin && (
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
export function ReporteVoz({ local }) {
  const { formatCurrency } = useCurrency()
  const [data, setData] = useState(null)
  const [date, setDate] = useState(localDay())
  const [view, setView] = useState('ventas')
  async function query(input) {
    const range = parseReport(input)
    const result = await salon('report', { local, ...range })
    setView(range.type)
    setDate(range.start)
    return { ...range, ...result }
  }
  const fmt = formatCurrency
  return (
    <section className="scroll-mt-16 p-4 sm:p-5 mb-6 border rounded-xl bg-white shadow-sm text-gray-900">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="font-semibold">Reportes por voz</h2>
      </div>
      <InputVoz
        admin
        date={date}
        setDate={setDate}
        query={query}
        onResult={setData}
        onClear={() => setData(null)}
      />
      {data && (
        <div className="mt-4 border-t pt-4" aria-live="polite">
          <p className="text-sm font-medium">
            Cobros del {display(data.start)}
            {data.start !== data.end ? ' al ' + display(data.end) : ''} · Hora de Paraguay
          </p>
          {!data.tickets ? (
            <p className="mt-3 text-slate-600">Sin cobros registrados en este período.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 my-4">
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
              {view === 'productos' ? (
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
                <Bars
                  title={data.start === data.end ? 'Ventas por hora' : 'Ventas por fecha'}
                  values={data.periods}
                  money={fmt}
                />
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
