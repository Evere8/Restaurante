import { clean } from './accionesVoz.mjs'
import { normalize, numeros, localDay } from './voz.mjs'
import { check, trim } from './salon.mjs'

export const ownerAI = (user) =>
  !!user && ['ADMIN', 'DESARROLLADOR'].includes(user.rol) && user.permisos?.configuracion !== false
export const weekDays = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
export const dayNumber = (date) => new Date(localDay(date) + 'T12:00Z').getUTCDay()
export const promoNote = (day) => 'Promoción semanal · Solo ' + weekDays[day]
export function activePromo(p, date = new Date()) {
  const note = String(p.motivo || '').trim()
  if (!note.startsWith('Promoción semanal · Solo ')) return true
  return note === promoNote(dayNumber(date))
}

export function clearSpeech(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["“«]\s*(.+?)\s*["”»]$/, '$1')
    .replace(/^(?:eh+|em+)[, ]+/i, '')
    // El dictado puede separar «mostra me». Corregir solo al inicio de consultas de lectura.
    .replace(
      /^(?:[mvb]ostr[aá]|muestr[aá])\s*me[, ]+(?=(?:tod[ao]s? )?(?:(?:las?|los?|el|una?) )?(?:facturas?|comprobantes?|ventas?|cobros?|productos?|gr[aá]ficos?|ganancias?|reportes?)\b)/i,
      'Mostrame ',
    )
    .replace(/\b(?:eme beju|embeju|m be ju|mbeyu|mbe yu)\b/gi, 'mbejú')
    .replace(/\b(?:chip[aá] guaz[uú]|chip[aá] guas[uú])(?=\s|[.,!?]|$)/gi, 'chipa guasu')
    .replace(/\b(?:cu erre|qu erre|q r)\b/gi, 'QR')
    .replace(/\b(una|dos|tres|cuatro|cinco|\d+) marr?omolada(s?)\b/gi, '$1 marmolada$2')
    .replace(/\b(?:mar molada|marmoleada)\b/gi, 'marmolada')
    .replace(
      /\b(para|en|de) las mesas (?=\d|uno\b|dos\b|tres\b|cuatro\b|cinco\b|seis\b|siete\b|ocho\b|nueve\b|diez\b)/gi,
      '$1 la mesa ',
    )
    .replace(/(?:^|\s)([\p{L}]+)(?:\s+\1)+(?=[\s.,!?]|$)/giu, (m, w) =>
      /^(?:no|sin|dos|tres|uno|una|si|sí|muy|un|más|mas|menos|y|cuatro|cinco|seis|siete|ocho|nueve|diez)$/i.test(
        w,
      )
        ? m
        : (m.startsWith(' ') ? ' ' : '') + w,
    )
    .trim()
}

export function chooseSpeech(rows) {
  let low = false
  const parts = rows.map((row) => {
    const candidates = Array.from(row).filter((r) => r?.transcript?.trim())
    if (!candidates.length) return ''
    const score = (r) => {
      const s = clean(r.transcript)
      const terms = s.match(
        /\b(?:facturas?|mesas?|cafe|leche|pedido|marmolada|mbeju|chipa|ventas|cobro|caja|entregue|termine|ganancias?|productos|efectivo|debito|prep[a-z]+)\b/g,
      )
      return (Number(r.confidence) || 0) + Math.min(3, terms?.length || 0) * 0.055
    }
    const best = candidates.reduce((a, b) => (score(b) > score(a) ? b : a))
    const similar = candidates.filter(
      (c) =>
        c !== best &&
        Math.abs(score(c) - score(best)) < 0.12 &&
        clean(c.transcript) !== clean(best.transcript),
    )
    if ((best.confidence > 0 && best.confidence < 0.76) || similar.length) low = true
    return best.transcript.trim()
  })
  return { text: clearSpeech(parts.join(' ')), low }
}

const period =
  /\b(?:hoy|ayer|anteayer|antes de ayer|esta semana|semana pasada|este mes|mes pasado|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?: (?:de )?20\d\d)?\b/
export function followUp(input, previous) {
  const s = clean(input)
    .replace(/^(?:y |ahora |lo mismo |pero |y ahora )+/, '')
    .replace(/^(?:(?:de|en|para|el|del|la|mes de) )+/, '')
  if (!previous?.input || !['invoice', 'report', 'chart'].includes(previous.kind)) return input
  const prev = normalize(previous.input).replace(/[.?!]$/, '')
  const bare = s.match(period)?.[0]
  if (bare === s) {
    if (previous.kind === 'invoice') return 'Facturas de ' + (previous.name || '') + ' de ' + bare
    if (previous.kind === 'chart') {
      const topic = previous.product
        ? 'unidades de ' + previous.product
        : { medios: 'medios de pago', productos: 'productos más vendidos', unidades: 'unidades' }[
            previous.metric
          ] || previous.metric
      return 'Mostrame un gráfico de ' + topic + ' de ' + bare
    }
    return (
      prev
        .replace(
          /(?:\bdel? (?:mes de )?|\ben (?:el mes de )?)?\b(?:hoy|ayer|anteayer|esta semana|semana pasada|este mes|mes pasado|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?: (?:de )?20\d\d)?\b/g,
          ' ',
        )
        .trim() +
      ' de ' +
      bare
    )
  }
  if (
    previous.kind === 'report' &&
    /^(?:(?:los |las )?productos(?: mas vendidos)?|medios de pago|propinas|clientes|ventas)$/.test(s)
  )
    return s + ' ' + (prev.match(period)?.[0] || 'hoy')
  if (
    previous.kind === 'invoice' &&
    /^y (?:de |para )/.test(clean(input)) &&
    !/\b(pedido|pago|cobr\w*|venta\w*|entreg\w*)\b/.test(s)
  )
    return 'Facturas de ' + s + ' ' + (prev.match(period)?.[0] || '')
  return input
}

export function wave64(samples) {
  const size = samples.length * 2
  const data = new Uint8Array(44 + size),
    dv = new DataView(data.buffer)
  const put = (i, v) => [...v].forEach((x, j) => (data[i + j] = x.charCodeAt(0)))
  put(0, 'RIFF')
  dv.setUint32(4, 36 + size, true)
  put(8, 'WAVEfmt ')
  dv.setUint32(16, 16, true)
  dv.setUint16(20, 1, true)
  dv.setUint16(22, 1, true)
  dv.setUint32(24, 16000, true)
  dv.setUint32(28, 32000, true)
  dv.setUint16(32, 2, true)
  dv.setUint16(34, 16, true)
  put(36, 'data')
  dv.setUint32(40, size, true)
  samples.forEach((x, i) => dv.setInt16(44 + i * 2, Math.round(Math.min(1, Math.max(-1, x)) * 32767), true))
  let raw = ''
  for (let i = 0; i < data.length; i += 16384) raw += String.fromCharCode(...data.subarray(i, i + 16384))
  return btoa(raw)
}

export function designIntent(input) {
  const s = clean(input)
  if (/^(?:no |nunca |cancela|borra|elimina)/.test(s)) return null
  if (
    /\b(?:deshace|deshacer|reverti|restaura)\b/.test(s) &&
    /diseno|personalizacion|vista|ultimo cambio/.test(s)
  )
    return { type: 'undo' }
  if (
    /\b(?:crea\w*|arma\w*|programa\w*|agrega\w*|pone\w*|quiero|hacer|hace\w*|configura\w*)\b/.test(s) &&
    /\b(?:promo|promocion|descuento)\b/.test(s)
  ) {
    const day = weekDays.findIndex((d) => s.includes(clean(d)))
    const percent = numeros(normalize(input)).match(/(\d{1,3})\s*(?:%|por ciento)/)?.[1]
    return { type: 'promo', percent: percent || '', day: day < 0 ? '' : String(day) }
  }
  if (
    /\b(?:move\w*|subi\w*|pone\w*|coloca\w*|lleva\w*|quiero|mostra\w*|deja\w*)\b/.test(s) &&
    /productos mas vendidos|top (?:5|cinco)|ranking de productos/.test(s) &&
    /arriba|primero|al inicio|abajo|al final|antes de/.test(s)
  )
    return { type: 'rank', first: !/(?:abajo|al final)/.test(s) }
  if (
    /\bpedidos\b/.test(s) &&
    /diseno|compact\w*|columnas?|tarjetas|agranda|ampli\w*|mas grandes/.test(s) &&
    !/grafico|venta|reporte/.test(s)
  )
    return {
      type: 'orders',
      layout: /grande|amplia|amplio|una columna|1 columna/.test(s)
        ? 'wide'
        : /normal|original/.test(s)
          ? 'normal'
          : 'compact',
    }
  if (/gastos?|egresos?/.test(s) && /seccion|control|panel|tarjeta|modulo|cuadro|tablero/.test(s)) {
    const category =
      s.match(
        /\b(?:gastos?|egresos?) (?:de |en |del |para )?(?:la )?(.+?)(?: en (?:el |mi )?(?:inicio|dashboard|panel)| por mes| mensual|$)/,
      )?.[1] || ''
    return { type: 'expenses', filter: category.slice(0, 42) }
  }
  if (
    /\b(?:crea\w*|programa\w*|desarrolla\w*|disena\w*|construi\w*|quiero|agrega\w*)\b/.test(s) &&
    /\b(?:seccion|modulo|funcionalidad|formulario|registro|lista de control|herramienta|pantalla nueva)\b/.test(
      s,
    )
  )
    return {
      type: 'module',
      title: trim(
        input
          .split(/\b(?:secci[oó]n|m[oó]dulo|formulario|registro|herramienta|funcionalidad)\b/i)
          .at(-1)
          .replace(/^\s*(de|para)\s+/i, ''),
        48,
      ),
      fields: [
        { label: 'Detalle', kind: 'text' },
        { label: 'Fecha', kind: 'date' },
        { label: 'Completado', kind: 'check' },
      ],
    }
  return null
}
export function validDesign(d) {
  const type = d?.type
  if (type === 'rank' && typeof d.first === 'boolean') return { type, first: d.first }
  if (type === 'orders' && ['normal', 'compact', 'wide'].includes(d.layout)) return { type, layout: d.layout }
  if (type === 'expenses' && clean(d.filter).length >= 2) return { type, filter: trim(d.filter, 42) }
  if (
    type === 'module' &&
    trim(d.title, 48) &&
    Array.isArray(d.fields) &&
    d.fields.length > 0 &&
    d.fields.length <= 6
  ) {
    const fields = d.fields.map((f) => {
      check(
        trim(f?.label, 30) && ['text', 'number', 'date', 'check'].includes(f.kind),
        'Revisá los campos de la sección.',
      )
      return { label: trim(f.label, 30), kind: f.kind }
    })
    check(
      new Set(fields.map((f) => clean(f.label))).size === fields.length,
      'Los campos deben tener nombres distintos.',
    )
    return { type, title: trim(d.title, 48), fields }
  }
  throw Error('Completá los datos de la vista.')
}
export function updatedLayout(current, spec, id) {
  const d = validDesign(spec)
  if (d.type !== 'module') return { ...current, [d.type]: d }
  const modules = current.modules || []
  check(modules.length < 6, 'Ya hay seis secciones activas.')
  check(!modules.some((m) => clean(m.title) === clean(d.title)), 'Esa sección ya existe.')
  return { ...current, modules: [...modules, { ...d, id }] }
}
