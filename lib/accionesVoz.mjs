import { check, methods, priceCart, uuid, trim, canReport } from './salon.mjs'
import { normalize, localDay, parseReport, move, numeros } from './voz.mjs'
import { paidHistoryStart } from './paidHistory.mjs'

export function voiceRights(user) {
  const allow = (name, roles) =>
    !!user && user.permisos?.[name] !== false && (roles.includes(user.rol) || user.permisos?.[name] === true)
  const managers = ['ADMIN', 'GERENTE', 'DESARROLLADOR', 'CAJERO']
  return {
    report: canReport(user),
    order: allow('pedidos', [...managers, 'MESERO']),
    cash: allow('cobro', managers),
  }
}
export const clean = (x) =>
  normalize(x)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
const numbers =
  'cero un dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte'.split(
    ' ',
  )
function quantity(w) {
  if (/^\d+$/.test(w)) return Number(w)
  if (['una', 'uno'].includes(w)) return 1
  return numbers.indexOf(w)
}
export function voiceIntent(input) {
  const s = normalize(input)
  if (
    /\b(borra|borrar|borra[rm]e|elimina|eliminar|cancelar|cancela|anula|anular|modifica|cambia|reembolsa|cobra|cobrame|marcar como pagado|no (hagas|crees|cargues))\b/.test(
      s,
    )
  )
    throw new Error(
      'Podés consultar ventas, buscar facturas o armar un pedido nuevo. Las demás operaciones se hacen en su pantalla.',
    )
  if (
    /\b(pedido|comanda|orden)\b/.test(s) &&
    /\b(crea(?:me|r)?|carga(?:me|r)?|agrega(?:me|r)?|registr[aá](?:me|r)?|arma(?:me|r)?|hace(?:me|r)?|anota(?:me|r)?|toma(?:me|r)?|nuevo|nueva|con|para|quiero)\b/.test(
      s,
    )
  )
    return 'order'
  if (
    /\b(facturas?|reimprim\w*|imprimir|imprimi|comprobantes?)\b/.test(s) &&
    !/\b(cuanto|cuantas|cuantos|total de facturas|reporte de facturas)\b/.test(s)
  )
    return 'invoice'
  return 'report'
}
const namedDate =
  /\b(anteayer|antes de ayer|ayer|hoy|(?:esta|la|ultima) semana(?: pasada| anterior)?|(?:este|el|ultimo) mes(?: pasado| anterior)?|mes pasado|semana pasada|lunes|martes|miercoles|jueves|viernes|sabado|domingo|(?:\d{1,2}|[a-z]+) (?:de )?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?: (?:de )?20\d\d)?|20\d\d-\d\d-\d\d|\d{1,2}[./-]\d{1,2}(?:[./-]20\d\d)?)\b/
// Extraer la fecha antes que el nombre. «El mes de octubre» no es un día.
const invoiceDate =
  /\b(?:anteayer|antes de ayer|ayer|hoy|esta semana|(?:la )?semana (?:pasada|anterior)|este mes|(?:el )?mes (?:pasado|anterior)|lunes|martes|miercoles|jueves|viernes|sabado|domingo|20\d\d-\d\d-\d\d|\d{1,2}[./-]\d{1,2}(?:[./-]20\d\d)?|(?:\d{1,2} (?:de )?|(?:el )?mes (?:de )?)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?: (?:del? )?20\d\d)?)\b/
export function invoiceQuery(input, now = new Date()) {
  const today = localDay(now)
  const s = numeros(normalize(input))
    .replace(/[.;:]+$/, '')
    .replace(/\b2 mil (\d{2})\b/g, '20$1')
    .replace(/\bultim[ao] (mes|semana)\b/g, '$1 anterior')
    .replace(/\b(el mes|la semana)$/, (m) => (m === 'el mes' ? 'este mes' : 'esta semana'))
  const date = s.match(invoiceDate)
  const range = date
    ? parseReport(date[0], today)
    : { start: localDay(new Date(paidHistoryStart(now))), end: today }
  // Si el año no se dictó, usar la última aparición del mes, también en enero.
  if (
    date &&
    /[a-z]/.test(date[0]) &&
    !/\b20\d\d\b/.test(date[0]) &&
    range.start.slice(0, 7) > today.slice(0, 7)
  ) {
    const previous = parseReport(date[0] + ' de ' + (Number(today.slice(0, 4)) - 1), today)
    range.start = previous.start
    range.end = previous.end
  }
  const name = clean(
    (date ? s.replace(date[0], ' ') : s).replace(
      /\b(?:pasame|pasa|busca(?:me|r)?|dame|mostra(?:me|r)?|muestre(?:me|s)?|muestra(?:me|s)?|quiero|necesito|que me|me podes|podrias|podes|listar?|imprim\w*|reimprim\w*|para (?:poder )?volver a|para|poder|por favor|todas?|todos?|las|una|ultima|ultimo|copia|ver|facturas?|comprobantes?|del? cliente|a nombre de|cliente|del dia|de nuevo|otra vez)\b/g,
      ' ',
    ),
  )
    .replace(/^(?:(?:de|del|el|la|a|por|para|me|en|durante|correspondientes?)\b\s*)+/, '')
    .replace(/(?: (?:de|del|el|a|por|para|en|durante|correspondientes?))+$/, '')
    .replace(/\b([a-z]+)(?: \1\b)+/g, '$1')
    .trim()
  if (name.length < 2 && !date)
    throw new Error('Decime un nombre o una fecha. Por ejemplo, «facturas de Ana Pérez de octubre».')
  return { name, start: range.start, end: range.end }
}
export const customerName = (o) =>
  o.factura_nombre || o.customers?.nombre || o.customer_nombre || o.nombre_cuenta || 'Sin nombre'
export function matchName(row, term, similar = false) {
  const phonetic = (v) =>
    v
      .replace(/z/g, 's')
      .replace(/c(?=[ei])/g, 's')
      .replace(/v/g, 'b')
  const words = clean(term).split(' ').filter(Boolean)
  return (
    !words.length ||
    [row.factura_nombre, row.customers?.nombre, row.customer_nombre, row.nombre_cuenta].some(
      (v) =>
        v &&
        words.every((w) =>
          clean(v)
            .split(' ')
            .some((t) => t.startsWith(w) || (similar && w.length >= 3 && phonetic(t) === phonetic(w))),
        ),
    )
  )
}
export function reportQuery(input, today = localDay()) {
  let s = normalize(input)
    .replace(/\b(cu erre|q r)\b/g, 'qr')
    .replace(/proyectos (?=mas vendid)/g, 'productos ')
  const top =
    s.match(
      /\b(?:top|primeros|primeras|los|las)\s+(\w+)\s*(?=(?:productos|platos|bebidas|mas vendid|clientes)\b)/,
    ) || s.match(/\btop\s+(\w+)\b/)
  const n = top ? quantity(top[1]) : -1
  if (n > 0) s = s.replace(top[0], ' ')
  const client = s.match(
    /\b(?:ventas (?:a|de la clienta|del cliente)|(?:le )?vendi(?:mos)? a|(?:del )?cliente)\s+(.+)/,
  )
  const name = client ? clean(client[1].split(namedDate)[0]).replace(/ (del|de|el|en|la|este)$/, '') : ''
  if (client) s = s.replace(client[0], client[0].replace(client[1], client[1].match(namedDate)?.[0] || ''))
  const compare = /\b(compara\w*|versus|vs|contra|respecto|diferencia)\b/.test(s)
  const split = s.split(
    /\s+(?:con|contra|versus|vs\.?|respecto a|frente a|y)\s+(?=(?:el |la )?(?:hoy|ayer|anteayer|semana|mes|lunes|martes|miercoles|jueves|viernes|sabado|domingo|\d))/,
  )
  const request = compare && split.length > 1 ? split[0] : s
  const range = parseReport(
    request +
      (/\b(clientes|quien|quienes|productos|platos|vendio|vendimos|efectivo|tarjeta|qr|vendi)\b/.test(request)
        ? ' ventas'
        : ''),
    today,
  )
  const previous = compare && split[1] ? parseReport(split[1], today) : null
  if (compare && !previous) {
    const days = (Date.parse(range.end) - Date.parse(range.start)) / 86400000 + 1
    range.compare = { start: move(range.start, -days), end: move(range.start, -1) }
  } else if (previous) range.compare = { start: previous.start, end: previous.end }
  const methodsMentioned = [...s.matchAll(/\b(efectivo|tarjetas?|qr|transferencia|debito|credito)\b/g)].map(
    (m) => m[1],
  )
  const method =
    methodsMentioned.length === 1
      ? methodsMentioned[0].replace(/s$/, '').toUpperCase()
      : methodsMentioned.length === 2 &&
          /^tarjetas?$/.test(methodsMentioned[0]) &&
          ['debito', 'credito'].includes(methodsMentioned[1])
        ? methodsMentioned[1].toUpperCase()
        : ''
  if (/\b(quien|quienes|clientes)\b/.test(s)) range.type = 'clientes'
  if (/\b(productos|platos|bebidas|mas vendid\w*)\b/.test(s)) range.type = 'productos'
  return { ...range, method, name, limit: n > 0 ? Math.min(n, 30) : 8 }
}
export function filterSales(rows, { name, method }) {
  return rows.filter((o) => {
    const value = String(o.metodo_pago || '').split(/[ (]/)[0]
    return (
      (!name || matchName(o, name)) &&
      (!method || value === method || value.startsWith(method + '_') || value === 'TARJETA_' + method)
    )
  })
}
const endMarker =
  /\b(?:(?:a )?nombre de|para|(?:(?:de|en) (?:la )?)?mesa|delivery|ya (?:me )?(?:pago|pagado|abono|cobrado|esta pagado)|pagado|pago en|paga con|sin pagar|no pago|pendiente de pago|en efectivo|por qr|con tarjeta|en preparacion|en cocina|ponelo|ponlo|colocalo|coloca|mandalo|envialo|enviar a|pasa a|preparacion|por favor)\b/
function title(x) {
  return x.replace(/(^| )\p{L}/gu, (c) => c.toUpperCase())
}
const singular = (s) =>
  clean(s)
    .replace(/\b(?:eme beju|embeju|m beju|m be yu|mbeyu)\b/g, 'mbeju')
    .replace(/\b(?:mar molada|marmoleada|amamolada|mamolada)\b/g, 'marmolada')
    .replace(/\bchipas? so o\b/g, 'chipa soo')
    .replace(/([a-z]{3,})s\b/g, '$1')
const sound = (word) =>
  word
    .replace(/z/g, 's')
    .replace(/c(?=[ei])/g, 's')
    .replace(/qu(?=[ei])|c|k/g, 'k')
    .replace(/v/g, 'b')
    .replace(/ll/g, 'y')
    .replace(/h/g, '')
function nearWord(a, b) {
  if (a.length < 4 || b.length < 4) return false
  const x = sound(a),
    y = sound(b)
  if (x === y) return true
  if (x.length < 5 || y.length < 5 || Math.abs(x.length - y.length) > 1) return false
  let i = 0
  while (i < x.length && x[i] === y[i]) i++
  return x.slice(i + Number(x.length >= y.length)) === y.slice(i + Number(y.length >= x.length))
}
export function choices(term, menu) {
  const t = singular(term)
  if (!t) return []
  const words = t.split(' ').filter((w) => !['de', 'la', 'con', 'y', 'en', 'del'].includes(w))
  return menu
    .map((p) => {
      const label = singular(p.nombre)
      const tokens = label.split(' ')
      const n = words.filter((w) => label.includes(w) || tokens.some((t) => nearWord(t, w))).length
      return {
        id: p.id,
        score: t === label ? 100 : n && n === words.length ? 60 : (20 * n) / words.length || 0,
      }
    })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
}
export function orderDraft(text, menu) {
  const s = normalize(text.replace(/,\s*(?=(?:un|una|dos|tres|cuatro|cinco|\d+)\s)/gi, ' y '))
    .replace(/[.:;]+/g, ' ')
    .replace(/\blas mesas\b/g, 'la mesa')
    .replace(/\bmesas\b/g, 'mesa')
    .replace(/\bpara las? mesa\b/g, 'para la mesa')
    .replace(/\b(?:empeparacion|empreparacion|enpreparacion|empeparando|en preparasion)\b/g, 'en preparacion')
    .replace(/\s+/g, ' ')
    .trim()
  const first = s.match(/\b(pedido|orden|comanda)\b/)
  if (!first) throw new Error('Empezá con «creame un pedido con…».')
  const body = s.slice(first.index + first[0].length).trim()
  const table = s.match(/\bmesa (?:numero )?([a-z0-9]+)\b/)?.[1] || ''
  const nextTable = s.match(/\bmesa (?:numero )?\w+ (?:y|o) (\w+)/)?.[1]
  const multiple =
    (s.match(/\bmesa\b/g) || []).length > 1 ||
    (nextTable && !['un', 'una'].includes(nextTable) && quantity(nextTable) > 0)
  const mesa = multiple
    ? ''
    : quantity(table) > 0
      ? String(quantity(table))
      : /^\d+[a-z]?$/.test(table)
        ? table
        : ''
  const person = s.match(
    /\b(?:(?:a )?nombre de(?:l cliente)?|para(?!\s+(?:llevar|retirar|(?:la )?mesa|preparar)))\s+(.+)/,
  )?.[1]
  let name = person
    ? title(
        person
          .split(endMarker)[0]
          .replace(/\b(?:con|de) (?:un|una|dos|\d+) .*/, '')
          .trim()
          .replace(/\s+(y|que|la|a|en)$/, '')
          .trim(),
      )
    : ''
  // Recuperar las tildes del nombre cuando están en la transcripción.
  if (name) {
    const original = text.match(/[\p{L}0-9]+/gu) || []
    const length = name.split(' ').length
    const found = original.findIndex((_, i) => clean(original.slice(i, i + length).join(' ')) === clean(name))
    if (found >= 0)
      name = title(
        original
          .slice(found, found + length)
          .join(' ')
          .toLowerCase(),
      )
  }
  const confirmed =
    /\b(?:ya (?:me )?(?:pago|abono|pagado|esta pagado|cobrado)|pagado|pago (?:en|con))\b/.test(s) &&
    !/\b(no|sin pagar|pendiente|va a pagar|paga despues|falta|aun|todavia|pago parcial|adelanto|debe|vuelto)\b/.test(
      s,
    )
  const modes = [
    /\befectivo\b/.test(s) && 'EFECTIVO',
    /\b(?:qr|cu erre)\b/.test(s) && 'QR',
    /\bdebito\b/.test(s) && 'TARJETA_DEBITO',
    /\bcredito\b/.test(s) && 'TARJETA_CREDITO',
  ].filter(Boolean)
  const method = confirmed && modes.length === 1 ? modes[0] : ''
  let list = body.replace(
    /^(?:nuevo |nueva )?(?:para (?:la )?mesa (?:numero )?\w+ |(?:en (?:la )?)?mesa (?:numero )?\w+ |para llevar )?(?:con |de |que tenga )?/,
    '',
  )
  const lead = list.match(/^(?:a nombre de|para) .+? (?:con |de )((?:un|una|dos|tres|cuatro|\d+)\b.+)/)
  if (lead) list = lead[1]
  list = list
    .split(endMarker)[0]
    .trim()
    .replace(/\s+(y|para|en la|a)$/, '')
  const lines = list
    .replace(/^(?:nuev[oa]|con|de|por favor)$/, '')
    .split(/\s+(?:y|mas|e)\s+|(?:,\s*)|(?<!^)\s+(?=(?:un|una|dos|tres|cuatro|cinco|\d+)\s+(?!ml\b|g\b|kg\b))/)
    .filter(Boolean)
    .map((part) => {
      let [first, ...rest] = part.trim().split(' ')
      const n = quantity(first),
        term = n >= 0 ? rest.join(' ') : part.trim()
      const options = choices(term, menu)
      return {
        term,
        cantidad: n >= 0 ? n : 1,
        id: options[0]?.score === 100 && options[1]?.score !== 100 ? options[0].id : '',
      }
    })
  if (lines.length > 25)
    throw new Error(
      'Indicá los productos. Por ejemplo, «un pedido con un café y dos medialunas a nombre de Ana».',
    )
  return {
    name,
    mesa,
    tipo: table
      ? 'SALA'
      : /para llevar|para retirar/.test(s)
        ? 'PARA_LLEVAR'
        : /delivery/.test(s)
          ? 'DELIVERY'
          : '',
    estado: /prepara(?:cion|ndo|r)|cocina/.test(s) ? 'PREPARANDO' : 'NUEVO',
    method,
    unclear: confirmed && !method,
    lines,
  }
}
export function quote(lines, menu, promos) {
  check(Array.isArray(lines) && lines.length > 0 && lines.length <= 25, 'Revisá los productos del pedido.')
  const combined = new Map()
  for (const l of lines) {
    check(
      uuid(l?.id) && Number.isInteger(l.cantidad) && l.cantidad >= 1 && l.cantidad <= 99,
      'Elegí cada producto y una cantidad del 1 al 99.',
    )
    combined.set(l.id, (combined.get(l.id) || 0) + l.cantidad)
  }
  const items = [...combined].map(([id, cantidad]) => ({ id, cantidad }))
  const priced = priceCart([{ items }], menu, promos, { preview: true })[0].items
  const takeaway = new Set(lines.filter((l) => l.para_llevar === true).map((l) => l.id))
  for (const item of priced) {
    if (takeaway.has(item.id)) item.nombre = '🥡 PARA LLEVAR - ' + item.nombre
  }
  const total = priced.reduce((n, i) => n + Math.round(i.precio * 100) * i.cantidad, 0) / 100
  check(total > 0 && total < 1e8, 'Verificá el importe del pedido.')
  return { items: priced, total }
}
export function checkDraft(u, b) {
  const rights = voiceRights(u)
  check(rights.order && (!b.method || rights.cash), 'No tenés permiso para registrar esa operación.', 403)
  check(
    b.confirmed === true && uuid(b.key) && ['NUEVO', 'PREPARANDO'].includes(b.estado),
    'Revisá y confirmá el pedido.',
  )
  check(['SALA', 'PARA_LLEVAR', 'DELIVERY'].includes(b.tipo), 'Elegí un tipo de pedido.')
  check(b.tipo !== 'SALA' || trim(b.mesa, 32), 'Falta la mesa.')
  check(
    !b.method || (Object.hasOwn(methods, b.method) && b.received === true),
    'Confirmá que recibiste el pago.',
  )
  check(trim(b.name, 80) || b.tipo === 'SALA', 'Completá el nombre del cliente.')
}
