'use client'
import { useState, useRef, useEffect } from 'react'
import { Mic, Square, AudioLines, Send, Loader2, ChevronRight, X } from 'lucide-react'
import { salon } from '@/lib/salon.mjs'
import { localDay, parseReport, display, menuQuery, normalize } from '@/lib/voz.mjs'
import { useCurrency } from '@/contexts/CurrencyContext'

function InputVoz({ admin = false, query, onResult, onClear, date, setDate }) {
  const [input, setInput] = useState('')
  const [stage, setStage] = useState('')
  const [error, setError] = useState('')
  const [notes, setNotes] = useState(false)
  const record = useRef(null),
    stopTimer = useRef(null)
  const picker = useRef(null),
    mic = useRef(null),
    worker = useRef(null),
    timer = useRef(null),
    sequence = useRef(0)
  const hints = admin
    ? ['Ventas de ayer', 'Productos de hoy', 'Pagos de esta semana']
    : ['Más vendidos', 'Más económicos', 'Promociones']
  const cancel = () => {
    sequence.current++
    const r = mic.current
    mic.current = null
    r?.abort()
    clearTimeout(stopTimer.current)
    const current = record.current
    record.current = null
    current?.stream.getTracks().forEach((t) => t.stop())
    clearTimeout(timer.current)
    worker.current?.terminate()
    worker.current = null
  }
  useEffect(() => () => cancel(), [])
  async function ask(value) {
    if (!value.trim()) return
    setInput(value)
    setStage('Buscando…')
    setError('')
    onClear()
    const n = ++sequence.current
    try {
      const data = await query(value)
      if (n === sequence.current) onResult(data)
    } catch (e) {
      if (n === sequence.current) setError(e.message)
    } finally {
      if (n === sequence.current) setStage('')
    }
  }
  async function recordLocal() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setNotes(true)
      setError('Este navegador no admite dictado. Adjuntá una nota de voz o escribí tu pregunta.')
      return
    }
    const seq = ++sequence.current
    setStage('Solicitando micrófono…')
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (seq !== sequence.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      const rec = new MediaRecorder(stream),
        parts = []
      record.current = rec
      rec.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data)
      }
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        clearTimeout(stopTimer.current)
        if (seq !== sequence.current) return
        record.current = null
        transcribe(new Blob(parts, { type: rec.mimeType }))
      }
      rec.start()
      setStage('Escuchando…')
      stopTimer.current = setTimeout(() => {
        if (rec.state === 'recording') rec.stop()
      }, 24000)
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      record.current = null
      setStage('')
      setError('Permití el acceso al micrófono o escribí tu consulta.')
    }
  }
  function start() {
    if (record.current) {
      if (record.current.state === 'recording') record.current.stop()
      return
    }
    if (mic.current) {
      mic.current.stop()
      return
    }
    setError('')
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Recognition) {
      setNotes(true)
      recordLocal()
      return
    }
    try {
      const r = new Recognition()
      mic.current = r
      r.lang = 'es-PY'
      r.interimResults = true
      r.continuous = false
      setStage('Escuchando…')
      let phrase = ''
      r.onresult = (e) => {
        if (mic.current !== r) return
        phrase = Array.from(e.results)
          .map((i) => i[0].transcript)
          .join(' ')
          .trim()
        setInput(phrase)
        if (e.results[e.results.length - 1].isFinal && phrase) {
          mic.current = null
          r.stop()
          ask(phrase)
        }
      }
      r.onend = () => {
        if (mic.current !== r) return
        mic.current = null
        setStage('')
        if (phrase) ask(phrase)
        else setError('No escuché la pregunta. Intentá de nuevo.')
      }
      r.onerror = (e) => {
        if (mic.current !== r) return
        mic.current = null
        setStage('')
        setError(
          e.error === 'not-allowed'
            ? 'Permití el micrófono en el navegador o escribí la consulta.'
            : 'No se pudo reconocer la voz. Probá adjuntar un audio o escribir la consulta.',
        )
      }
      r.start()
    } catch {
      mic.current = null
      setStage('')
      setError('No se pudo iniciar el micrófono. Podés escribir la pregunta.')
    }
  }
  async function file(e) {
    const audio = e.target.files?.[0]
    e.target.value = ''
    if (audio) transcribe(audio)
  }
  async function transcribe(audio) {
    const seq = ++sequence.current
    setError('')
    setStage('Preparando audio…')
    try {
      if (audio.size > 8000000) throw new Error('Elegí un archivo menor a 8 MB.')
      const decoder = new OfflineAudioContext(1, 1, 16000)
      const buffer = await decoder.decodeAudioData(await audio.arrayBuffer())
      if (buffer.duration > 30 || buffer.duration < 0.3)
        throw new Error('Elegí un audio de entre 1 y 30 segundos.')
      if (seq !== sequence.current) return
      const samples = buffer.getChannelData(0).slice()
      setStage('Transcribiendo en este dispositivo…')
      const w = worker.current ?? new Worker('/salon-voz.js', { type: 'module' })
      worker.current = w
      const fail = () => {
        if (seq !== sequence.current) return
        cancel()
        setStage('')
        setError('No pude transcribir el audio. Probá con el micrófono o escribí tu pregunta.')
      }
      timer.current = setTimeout(fail, 180000)
      w.onerror = fail
      w.onmessage = ({ data }) => {
        if (seq !== sequence.current) return
        clearTimeout(timer.current)
        if (data.text) ask(data.text)
        else fail()
      }
      w.postMessage(samples, [samples.buffer])
    } catch (e) {
      if (seq === sequence.current) {
        setStage('')
        setError(e.name === 'Error' ? e.message : 'El dispositivo no pudo leer ese audio. Probá MP3 o WAV.')
      }
    }
  }
  const busy = !!stage,
    listening = stage === 'Escuchando…'
  return (
    <div className="space-y-2">
      <form
        className="flex gap-2 items-center"
        onSubmit={(e) => {
          e.preventDefault()
          ask(input)
        }}
      >
        <button
          type="button"
          aria-label={listening ? 'Detener dictado' : 'Consultar por voz'}
          title="Consultar por voz"
          disabled={busy && !listening}
          onClick={start}
          className={
            'flex shrink-0 items-center justify-center rounded-full h-11 w-11 text-white disabled:opacity-60 ' +
            (listening ? 'bg-red-600 animate-pulse' : 'bg-orange-600 hover:bg-orange-700')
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
            placeholder={admin ? 'Ventas del 12 de mayo' : 'Preguntá por un plato'}
            disabled={busy}
            onChange={(e) => setInput(e.target.value)}
          />
          {input && !busy && (
            <button
              type="button"
              className="px-2 text-gray-500"
              onClick={() => {
                setInput('')
                setError('')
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
            disabled={busy || !input.trim()}
            aria-label="Consultar"
          >
            {busy && !listening ? <Loader2 className="animate-spin" size={18} /> : <Send size={18} />}
          </button>
        </div>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {admin && (
          <div className="flex items-center gap-1">
            <input
              type="date"
              className="border bg-white rounded-lg p-1.5 text-sm"
              aria-label="Día del reporte por voz"
              value={date}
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
        <button
          type="button"
          disabled={busy}
          onClick={() => setNotes(!notes)}
          aria-expanded={notes}
          className="flex items-center gap-1 p-2 text-xs text-slate-600"
        >
          <AudioLines size={16} /> Adjuntar audio
        </button>
      </div>
      {notes && (
        <div className="bg-slate-50 rounded-lg p-3 text-xs text-slate-700">
          Audio de hasta 30 segundos. Descarga inicial del modelo de voz en tu dispositivo. Se recomienda
          Wi-Fi.
          <input type="file" accept="audio/*,.m4a,.ogg,.opus" hidden ref={picker} onChange={file} />
          <button
            type="button"
            onClick={() => picker.current?.click()}
            disabled={busy}
            className="ml-1 underline font-medium"
          >
            Elegir audio
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={recordLocal}
            className="ml-3 underline font-medium"
          >
            Grabar acá
          </button>
        </div>
      )}
      {stage && (
        <div className="text-sm text-gray-600" role="status">
          {stage}{' '}
          {busy && !listening && (
            <button
              onClick={() => {
                cancel()
                setStage('')
              }}
              type="button"
              className="underline"
            >
              Cancelar
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="text-red-700 text-sm" role="alert">
          {error}
        </p>
      )}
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
    <section className="p-4 sm:p-5 mb-6 border rounded-xl bg-white shadow-sm text-gray-900">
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
