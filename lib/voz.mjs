import { readPaidOrder } from './checkoutAmounts.mjs'
export const normalize = (x) =>
  String(x ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[¿?¡!,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const meses =
  'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ')
const nums =
  'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve treinta'.split(
    ' ',
  )
export function numeros(s) {
  return s
    .replace(/\btreinta y uno\b/g, '31')
    .replace(/\bprimero\b/g, '1')
    .replace(/[a-z]+/g, (w) => (nums.indexOf(w) > 0 ? String(nums.indexOf(w)) : w))
}
const zone = 'America/Asuncion'
const fmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const hour = new Intl.DateTimeFormat('es-PY', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' })
export const localDay = (date = new Date()) => fmt.format(date)
export const move = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
export const display = (d) => d.split('-').reverse().join('/')
export const validDay = (d) =>
  /^(20\d\d)-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && move(d, 0) === d
export function interval(start, end) {
  if (
    !validDay(start) ||
    !validDay(end) ||
    start > end ||
    Date.parse(end) - Date.parse(start) > 365 * 86400000
  )
    throw new Error('Usá fechas válidas, en orden, con un máximo de 366 días.')
  // Hallar medianoche local con la zona horaria de Paraguay, también para años con horario de verano.
  const first = (d) => {
    let lo = Date.parse(d) - 86400000,
      hi = lo + 2 * 86400000
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (localDay(mid) < d) lo = mid
      else hi = mid
    }
    return new Date(hi).toISOString()
  }
  return [first(start), first(move(end, 1))]
}
export function parseReport(input, today = localDay()) {
  const s = numeros(normalize(input).replace(/[.:;]+$/, ''))
    .replace(/\baller\b/g, 'ayer')
    .replace(/\b2 mil (\d{2})\b/g, '20$1')
    .replace(/\bsetiembre\b/g, 'septiembre')
  const year = Number(today.slice(0, 4)),
    month = Number(today.slice(5, 7))
  const fail = () => {
    throw new Error(
      'No identifiqué la fecha. Probá «ventas del 15 de diciembre» o elegí el día en el calendario.',
    )
  }
  const day = (d, m, y) => {
    const str = [y ?? year, String(m ?? month).padStart(2, '0'), String(d).padStart(2, '0')].join('-')
    if (!validDay(str)) fail()
    return str
  }
  const type = /producto|plato|mas vendid|menu|comida|mas pedid/.test(s)
    ? 'productos'
    : /pago|tarjeta|efectivo|transferencia|\bqr\b/.test(s)
      ? 'medios'
      : /propina/.test(s)
        ? 'propinas'
        : 'ventas'
  let start,
    end = today
  const matches = [...s.matchAll(/(\d{4})-(\d\d)-(\d\d)|\b(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{4}))?\b/g)]
  const md = s.match(
    new RegExp(
      '(?:\\b(\\d{1,2})\\s+(?:al|a|hasta el|y)\\s+)?\\b(\\d{1,2})\\s+(?:de )?(' +
        meses.join('|') +
        ')(?: (?:de |del )?(20\\d\\d))?\\b',
    ),
  )
  const week = s.match(/(lunes|martes|miercoles|jueves|viernes|sabado|domingo)/)
  const last = s.match(/ultimos? (\d{1,3}) dias?/)
  const one = s.match(/\b(?:dia|del|el) (\d{1,2})\b/)
  const namedMonth = meses.find((m) => s.split(' ').includes(m))
  const dt = (m) => (m[1] ? day(m[3], m[2], m[1]) : day(m[4], m[5], m[6]))
  if (matches.length) {
    if (matches.length > 2 || /\b\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2}\b/.test(s)) fail()
    start = dt(matches[0])
    end = dt(matches.at(-1))
  } else if (md) {
    const m = meses.indexOf(md[3]) + 1
    start = day(md[1] || md[2], m, md[4])
    end = day(md[2], m, md[4])
    const other = s.slice(md.index + md[0].length).trim()
    if (/^(al|hasta|y) /.test(other)) end = parseReport(other, today).end
  } else if (/anteayer|antes de ayer/.test(s)) start = end = move(today, -2)
  else if (/ayer/.test(s)) start = end = move(today, -1)
  else if (last) {
    if (+last[1] < 1) fail()
    start = move(today, 1 - Number(last[1]))
  } else if (/semana/.test(s)) {
    const monday = move(today, -((new Date(today).getUTCDay() + 6) % 7))
    start = /pasada|anterior/.test(s) ? move(monday, -7) : monday
    if (start !== monday) end = move(monday, -1)
  } else if (/mes pasado|mes anterior/.test(s)) {
    end = move(day(1), -1)
    start = end.slice(0, 8) + '01'
  } else if (/este mes|del mes|mensual/.test(s) && !namedMonth) start = day(1)
  else if (week) {
    const i = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'].indexOf(week[0])
    const diff = (new Date(today).getUTCDay() - i + 7) % 7
    start = end = move(today, -(diff || (/pasado|ultimo/.test(s) ? 7 : 0)))
  } else if (one) start = end = day(one[1])
  else if (namedMonth) {
    if (/\b(?!20\d\d)\d+\b/.test(s)) fail()
    const m = meses.indexOf(namedMonth) + 1,
      y = Number(s.match(/\b20\d\d\b/)?.[0] || year)
    start = day(1, m, y)
    end = move(day(1, (m % 12) + 1, y + (m === 12 ? 1 : 0)), -1)
  } else if (
    /\bhoy\b/.test(s) ||
    (!/\d|manana|ano|fecha/.test(s) && /reporte|ventas|cobr|vend|propina|factur|pago|ticket|informe/.test(s))
  )
    start = today
  else fail()
  interval(start, end)
  return { start, end, type }
}
export function summary(orders, single, limit = 8) {
  const clients = new Map(),
    products = new Map(),
    periods = new Map(),
    tipPeriods = new Map(),
    methods = new Map()
  const add = (map, key, n) => map.set(key, (map.get(key) || 0) + Number(n || 0))
  let total = 0,
    tips = 0
  for (const row of orders) {
    const o = readPaidOrder(row, String)
    add(clients, o.customers?.nombre || o.customer_nombre || o.nombre_cuenta || 'Sin nombre', o.total)
    total += Number(o.total)
    tips += Number(o.propina || 0)
    const key = single ? hour.format(new Date(o.fecha_pago)) + ':00' : localDay(new Date(o.fecha_pago))
    add(periods, key, o.total)
    add(tipPeriods, key, o.propina)
    add(methods, o.metodo_pago?.split(/[ (]/)[0] || 'Otro', o.total)
    for (const line of o.order_items || [])
      add(
        products,
        String(line.nombre_item_snapshot || 'Producto')
          .replace(/^🆕\s*/, '')
          .replace(/ · sin cargo$/, ''),
        line.cantidad,
      )
  }
  const ranked = (m) => [...m].sort((a, b) => b[1] - a[1])
  return {
    total,
    tips,
    tickets: orders.length,
    clients: ranked(clients).slice(0, limit),
    products: ranked(products).slice(0, limit),
    methods: ranked(methods),
    periods: [...periods].sort(([a], [b]) => a.localeCompare(b)),
    tipPeriods: [...tipPeriods].sort(([a], [b]) => a.localeCompare(b)),
  }
}
export function menuQuery(input, products, rank = [], price = (p) => Number(p.precio_base)) {
  const s = numeros(normalize(input))
    .replace(/\bpratos?\b/g, 'platos')
    .replace(/\b(cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien)\b/g, (w) =>
      String(40 + 10 * 'cuarenta cincuenta sesenta setenta ochenta noventa cien'.split(' ').indexOf(w)),
    )
    .replace(/(\d)\.(?=\d{3}\b)/g, '$1')
    .replace(/\b(\d0) y (\d) mil\b/g, (_, a, b) => String(Number(a) + Number(b)) + ' mil')
    .replace(
      /\b(?:del restaurante|del local|de la casa|en el restaurante|en este local|de este lugar|en este momento)\b/g,
      ' ',
    )
  const popular = /vendid|popula|pedid|favorit|recomenda|mas (?:piden|sale|se vend)|que se vende/.test(s)
  const cheap = /economi|barat|menor precio|accesibl|cuesta menos|mas bajo/.test(s)
  const expensive = /mas car[oa]|mayor precio/.test(s)
  const budget = s.match(
    /(?:hasta|menos de|menor(?:es)? (?:a|que)|por debajo de|por|tengo|con|no pase[n]? de|maximo de|presupuesto de) (?:gs\.? )?(\d+)(?:\s*(mil)\b)?/,
  )
  const cap = budget ? Number(budget[1]) * (budget[2] ? 1000 : 1) : Infinity
  const strip =
    'que cual cuales cuanto cuestan cuesta tienen hay tienen vendes tienen quiero me mostras mostrame mostrar muestra ver saber decime dime recomendame productos platos opciones son tus tu los las la el un una del al por de en para y a es se mas menos con favor carta menu hoy como me recomendas precio precios salen vale valen cuesta asequibles esta estan vendido vendidos venden vendido vendidas pedidas pedidos piden economicos baratas baratos populares barato economico economicas economica caras caros caras bajo caros caro mejor mejores tenes guaranies gs hasta mil debajo pesos tengo dentro menor menores maximo presupuesto puede podrias puedes dar dame algo no pase pasen venden sale comida comidas comer haya como mostrarme muestrame mostra me ver quisiera necesito conocer pedir porfavor favor hay porfa queres'.split(
      ' ',
    )
  const words = s
    .replace(budget?.[0] || '', '')
    .replace(/[^a-z0-9 ]/g, '')
    .split(' ')
    .filter(
      (w) =>
        w.length > 1 &&
        !strip.includes(w) &&
        !/^(recomend|popular|favorit|econom|vendid|accesib|mostra|pedid|barat|costar|cuant)/.test(w) &&
        !/^\d+$/.test(w),
    )
    .map((w) => w.replace(/s$/, ''))
  const special = /promo|oferta|descuento/.test(s)
  const terms = words.filter((w) => !/^(promo|oferta|descuento)/.test(w))
  const similar = (w, t) => {
    if (w.length < 5 || Math.abs(w.length - t.length) > 1) return false
    let i = 0,
      j = 0,
      edits = 0
    while (i < w.length && j < t.length) {
      if (w[i] === t[j]) {
        i++
        j++
        continue
      }
      if (++edits > 1) return false
      if (w.length >= t.length) i++
      if (t.length >= w.length) j++
    }
    return edits + w.length - i + t.length - j <= 1
  }
  if (
    !terms.length &&
    !special &&
    !cheap &&
    !popular &&
    !budget &&
    !expensive &&
    !/menu|plato|comida|carta|producto/.test(s)
  )
    return { list: [], message: 'Probá con un plato, una categoría o un precio.' }
  const list = products
    .filter((p) => {
      if (!Number.isFinite(price(p)) || price(p) < 0 || Number(p.precio_base) < 0) return false
      if (!terms.length && !special) {
        const extra =
          /^(extra|agregado|adicional|descuento|dto|recargo|velita|cubierto|delivery|envio|propina)s?\b/.test(
            normalize(p.nombre),
          )
        const group = [p.menu_categories?.nombre, p.subcategory?.nombre].some((n) =>
          /^(agregados?|adicionales?|extras?|descuentos?|modificadores?|delivery)\b/.test(normalize(n)),
        )
        if (extra || group || !price(p)) return false
      }
      const name = normalize(
        [p.nombre, p.descripcion, p.menu_categories?.nombre, p.subcategory?.nombre].join(' '),
      )
      return (
        p.disponible !== false &&
        terms.every((w) => name.includes(w) || name.split(' ').some((t) => similar(w, t))) &&
        (special ? p.enOferta : true) &&
        (/menos de|menor|debajo/.test(budget?.[0]) ? price(p) < cap : price(p) <= cap) &&
        (!popular || rank.includes(p.id))
      )
    })
    .sort((a, b) =>
      popular
        ? rank.indexOf(a.id) - rank.indexOf(b.id)
        : expensive
          ? price(b) - price(a)
          : cheap || budget
            ? price(a) - price(b)
            : 0,
    )
  const label = popular
    ? 'Más vendidos · últimos 30 días'
    : cheap
      ? 'Menores precios'
      : expensive
        ? 'Mayores precios'
        : special
          ? 'Promociones'
          : 'Opciones de la carta'
  return {
    list: list.slice(0, 8),
    message: list.length
      ? label
      : popular
        ? 'No hay ventas registradas para esa consulta en los últimos 30 días.'
        : 'No encontré opciones para esa búsqueda. Probá otra categoría o precio.',
  }
}
