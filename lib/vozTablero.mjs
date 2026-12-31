import { clean, matchName, customerName } from './accionesVoz.mjs'
import { numeros, localDay, move, parseReport } from './voz.mjs'
import { readPaidOrder } from './checkoutAmounts.mjs'

export const metrics = {
  ventas: 'Ventas netas',
  producto: 'Unidades del producto',
  ganancia: 'Ganancia bruta estimada',
  pedidos: 'Pedidos cobrados',
  ticket: 'Ticket promedio',
  propinas: 'Propinas',
  productos: 'Productos más vendidos',
  unidades: 'Unidades vendidas',
  medios: 'Ventas por medio de pago',
}
const routes = {
  inicio: 'dashboard',
  tablero: 'dashboard',
  dashboard: 'dashboard',
  cocina: 'kds',
  caja: 'cobro',
  cobros: 'cobro',
  cobro: 'cobro',
  stock: 'stock',
  inventario: 'stock',
  pedidos: 'pedidos',
  reportes: 'reportes',
  clientes: 'clientes',
  configuracion: 'configuracion',
  cupones: 'cupones',
  menu: 'menu',
  pagos: 'pagos',
}
export function routeFor(input) {
  const x = clean(input).match(
    /^(?:por favor )?(?:abri(?:me|r)?|abre(?:me)?|ir a|anda a|llevame a|vamos a|mostrame) (?:(?:la pantalla de |la seccion de )?(?:los |el |las |la )?)?([a-z]+)(?: por favor)?$/,
  )
  return x && Object.hasOwn(routes, x[1]) ? '/' + routes[x[1]] : null
}
export function cashQuery(input) {
  const s = numeros(clean(input)).replace(/\b(?:cu erre|q r|qr)\b/g, 'qr')
  const verb =
    /\b(?:cobra(?:me|le|r|rle)?|hacer (?:el |un )?cobro|hace(?:me)? (?:el |un )?cobro|registr(?:a|ar) (?:el |un )?(?:pago|cobro)|marc[aá]r? como pagado)\b/
  if (!verb.test(s) || /^(?:cuanto|cuando|quien|que|reporte|detalle|mostrame cuanto)\b/.test(s)) return null
  if (
    /\b(no|nunca|cancel\w*|anul\w*|borra\w*|reembols\w*|devuelve|sin cobrar|pendiente de pago|si|crea\w*|nuevo|nueva)\b/.test(
      s,
    )
  )
    throw Error('No preparé ningún cobro. Indicá un pedido ya entregado y su mesa o cliente.')
  const mesa = [...s.matchAll(/\bmesa (?:numero |nro )?([a-z0-9]+)\b/g)]
  if (mesa.length > 1 || /\bmesas\b/.test(s)) throw Error('Elegí una sola mesa para revisar el cobro.')
  const method = [
    ['efectivo', 'EFECTIVO'],
    ['qr', 'QR'],
    ['debito', 'TARJETA_DEBITO'],
    ['credito', 'TARJETA_CREDITO'],
    ['transferencia', 'TRANSFERENCIA'],
  ].filter(([word]) => s.split(' ').includes(word))
  if (method.length > 1) throw Error('Para un pago mixto, seleccioná los importes en Caja.')
  const rest = s
    .replace(verb, ' ')
    .replace(mesa[0]?.[0] || '', ' ')
    .replace(
      /\b(?:me podes|podes|podrias|quiero|por favor|necesito|a nombre de|al cliente|cliente|(?:en |con )?(?:tarjeta (?:de )?)?(?:debito|credito|qr|efectivo|tarjeta|transferencia)|pedido|consumo|cuenta|del|el|la|a|de|en|por|con|para|al|ahora|ya)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
  if ((!mesa.length && rest.length < 2) || /\b(?:propina|pesos|mil|guaranies|y|\d+)\b/.test(rest))
    throw Error('Decime la mesa o el nombre. El importe y la propina se revisan en Caja.')
  return { mesa: mesa[0]?.[1] || '', name: rest, method: method[0]?.[1] || '' }
}
export function pending(rows, q, local) {
  return rows.flatMap((row) => {
    if (row.estado !== 'ENTREGADO' || row.fecha_pago || row.metodo_pago) return []
    if (q.mesa && clean(row.mesa).replace(/^mesa /, '') !== q.mesa) return []
    const o = { ...row, customers: row.customers?.restaurant_id === local ? row.customers : null }
    if (q.name && !matchName(o, q.name)) return []
    return [
      {
        id: o.id,
        mesa: o.mesa,
        name: customerName(o),
        total: Number(o.total),
        items: (o.order_items || []).map((i) => i.cantidad + ' × ' + i.nombre_item_snapshot),
      },
    ]
  })
}
const calendarPeriod =
  /\b(?:(?:(?:[0-3]?\d) (?:de )?)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?: (?:de |del )?20\d\d)?|mes pasado|mes anterior|anteayer|antes de ayer)\b/
export function chartQuery(text) {
  const s = numeros(clean(text))
  if (/\b(pedido|comanda|orden)\b/.test(s) && /\b(para|a nombre de|ya pago)\b/.test(s)) return null
  const layout =
    /\b(dashboard|tablero|pantalla de inicio|inicio|grafico|grafica|una tarjeta de|cuadrito|cuadro|panel|puntitos|puntos|diagrama|barras|curva)\b/.test(
      s,
    )
  const monthly =
    /\b(meses|mensual(?:es)?|por mes|cada mes|mes a mes|del ano|este ano|ano pasado|ultim[oa] ano)\b/.test(s)
  if (!layout && !monthly && !/\b(ganancias?|rentabilidad|utilidad(?:es)?)\b/.test(s)) return null
  if (/\b(no|nunca|anular|cancelar)\b/.test(s)) throw Error('No cambié el tablero.')
  if (layout && /\b(deshace|deshacer|reverti|restaura el anterior)\b/.test(s)) return { mode: 'undo' }
  const calendar = s.match(calendarPeriod)?.[0]
  const topic = calendar
    ? s
        .replace(calendar, '')
        .trim()
        .replace(/ (?:en el mes de|del mes de|en|de|del|para)$/, '')
    : s
  const search = topic.match(
    /\b(?:del producto|para el producto|unidades de|ventas (?:de|del)(?: la)?)(?: producto)? (.+?)(?= (?:mes a mes|por mes|por dia|por semana|mensual\w*|cada mes|en (?:el|mi) (?:dashboard|tablero|inicio)|con (?:puntos|barras|puntitos)|de (?:este|los ultimos|ayer|hoy)|durante|del ano|de 20\d\d|por favor)\b|$)/,
  )?.[1]
  const product =
    search &&
    !/^(?:hoy|ayer|anteayer|semana|la semana|la tienda|mes|cada|ano|los|este|esta|mi|productos|ultimos|hace|enero 20|[0-9]+|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/.test(
      search,
    )
      ? search
      : ''
  const metric = product
    ? 'producto'
    : /\b(ganancias?|rentabilidad|utilidades?|utilidad|margen)\b/.test(s)
      ? 'ganancia'
      : /propina/.test(s)
        ? 'propinas'
        : /ticket|promedio/.test(s)
          ? 'ticket'
          : /metodos? de pago|medios? de pago|formas? de pago/.test(s)
            ? 'medios'
            : /mas vendid|ranking|por producto|principales productos/.test(s)
              ? 'productos'
              : /productos?|platos?|unidades/.test(s)
                ? monthly
                  ? 'unidades'
                  : 'productos'
                : /pedidos?|cantidad de cobros/.test(s)
                  ? 'pedidos'
                  : /ventas?|vend[iou]|cobros?|ingresos?|facturacion|recaudacion/.test(s)
                    ? 'ventas'
                    : null
  if (!metric) return null
  if (/\b(elimina\w*|quita\w*|borra\w*|saca\w*)\b/.test(s)) {
    if (!layout) throw Error('Solo podés quitar gráficos del inicio.')
    return { metric, mode: 'remove' }
  }
  const mode =
    layout &&
    /\b(agrega\w*|anadi\w*|pone\w*|coloca\w*|crea\w*|fija\w*|quiero|inclui\w*|guarda\w*|arma\w*|hace\w*|deja\w*|cambi\w*|modifica\w*|reemplaza\w*)\b/.test(
      s,
    )
      ? 'pin'
      : 'preview'
  if (calendar)
    return {
      mode,
      metric,
      ...(product ? { product } : {}),
      daily: true,
      range: calendar,
      count: 31,
      style: /barras?/.test(s) || ['productos', 'medios'].includes(metric) ? 'bars' : 'line',
    }
  const period = s.match(/\b(\d+) (mes(?:es)?|dias?)\b/)
  const year = s.match(/\b(20\d\d)\b/)
  const daily =
    period?.[2].startsWith('dia') ||
    (!monthly && !year && /\b(dias?|diarios?|semana|hoy|ayer|este mes)\b/.test(s))
  const count = period ? Number(period[1]) : daily ? (/\b(hoy|ayer)\b/.test(s) ? 1 : 7) : 12
  if (!count || count > (daily ? 31 : 12)) throw Error('Usá hasta 12 meses o 31 días para el gráfico.')
  const range = year
    ? year[1]
    : /ano pasado/.test(s)
      ? 'previousYear'
      : /este ano|del ano/.test(s)
        ? 'year'
        : /ayer/.test(s)
          ? 'yesterday'
          : /este mes/.test(s)
            ? 'month'
            : 'rolling'
  return {
    mode,
    metric,
    count,
    range:
      !period && !year && /semana/.test(s)
        ? /semana (pasada|anterior)/.test(s)
          ? 'lastWeek'
          : 'week'
        : range,
    ...(product ? { product } : {}),
    daily: !!daily,
    style: /barras?/.test(s) || ['productos', 'medios'].includes(metric) ? 'bars' : 'line',
  }
}
export function chartRange(c, today = localDay()) {
  if (
    !c ||
    !Object.hasOwn(metrics, c.metric) ||
    (c.metric === 'producto' &&
      (typeof c.product !== 'string' || c.product.length > 80 || !clean(c.product))) ||
    !Number.isInteger(c.count) ||
    c.count < 1 ||
    c.count > (c.daily ? 31 : 12) ||
    !['line', 'bars'].includes(c.style)
  )
    throw Error('Gráfico inválido.')
  const year = +today.slice(0, 4)
  if (
    typeof c.range === 'string' &&
    c.range &&
    c.range.length < 40 &&
    c.range.match(calendarPeriod)?.[0] === c.range
  ) {
    const period = parseReport('ventas de ' + c.range, today)
    if (period.start > today) throw Error('Ese período todavía no empezó.')
    return [period.start, period.end > today ? today : period.end]
  }
  if (c.range === 'week' || c.range === 'lastWeek') {
    const period = parseReport(c.range === 'week' ? 'ventas esta semana' : 'ventas semana pasada', today)
    return [period.start, period.end]
  }
  if (c.range === 'yesterday') return [move(today, -1), move(today, -1)]
  if (c.range === 'month') return [today.slice(0, 7) + '-01', today]
  if (c.range === 'year') return [year + '-01-01', today]
  if (c.range === 'previousYear') return [year - 1 + '-01-01', year - 1 + '-12-31']
  if (/^20\d\d$/.test(c.range) && Number(c.range) <= year)
    return [c.range + '-01-01', Number(c.range) === year ? today : c.range + '-12-31']
  if (c.range !== 'rolling') throw Error('Período inválido.')
  if (c.daily) return [move(today, 1 - c.count), today]
  return [new Date(Date.UTC(year, Number(today.slice(5, 7)) - c.count, 1)).toISOString().slice(0, 10), today]
}
export function series(rows, c, costs, start, end) {
  const periods = new Map(),
    rank = new Map()
  const key = (d) => (c.daily ? d : d.slice(0, 7))
  const add = (k, n) => rank.set(k, (rank.get(k) || 0) + Number(n || 0))
  for (let d = start; d <= end; d = move(d, 1))
    if (!periods.has(key(d))) periods.set(key(d), { n: 0, sum: 0, missing: false })
  const terms = c.metric === 'producto' ? clean(c.product).split(' ') : []
  for (const row of rows) {
    const o = readPaidOrder(row, String),
      bucket = periods.get(key(localDay(new Date(o.fecha_pago))))
    if (!bucket) continue
    if (terms.length) {
      const hits = (o.order_items || []).filter((i) => {
        const words = clean(i.nombre_item_snapshot).split(' ')
        return terms.every((w) => words.includes(w))
      })
      if (hits.length) {
        bucket.n++
        for (const item of hits) bucket.sum += Number(item.cantidad)
      }
      continue
    }
    bucket.n++
    const amount = Number(o.total)
    const items = o.order_items || []
    switch (c.metric) {
      case 'pedidos':
        bucket.sum++
        break
      case 'propinas':
        bucket.sum += Number(o.propina || 0)
        break
      case 'medios':
        add(o.metodo_pago?.split(/[ (]/)[0] || 'Otro', amount)
        break
      case 'productos':
        for (const i of items)
          add(
            (i.nombre_item_snapshot || 'Producto').replace(/^🆕\s*/, '').replace(/ · sin cargo$/, ''),
            i.cantidad,
          )
        break
      case 'unidades':
        for (const i of items) bucket.sum += Number(i.cantidad)
        break
      case 'ganancia':
        bucket.sum += amount
        if (!items.length) bucket.missing = true
        for (const i of items) {
          const cost = Number(costs.get(i.menu_item_id))
          if (!(cost > 0 && Number.isFinite(cost) && Number(i.cantidad) > 0)) bucket.missing = true
          else bucket.sum -= cost * Number(i.cantidad)
        }
        break
      default:
        bucket.sum += amount
    }
  }
  if (['productos', 'medios'].includes(c.metric))
    return [...rank]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, value]) => ({ name, value }))
  return [...periods].map(([d, b]) => ({
    name: c.daily
      ? d.slice(5).split('-').reverse().join('/')
      : 'ene feb mar abr may jun jul ago sep oct nov dic'.split(' ')[Number(d.slice(5, 7)) - 1] +
        ' ' +
        d.slice(2, 4),
    value: b.missing ? null : b.sum / (c.metric === 'ticket' && b.n ? b.n : 1),
    tickets: b.n,
  }))
}

export const canAdvance = (u) =>
  !!u &&
  (u.permisos?.pedidos === true ||
    (['ADMIN', 'DESARROLLADOR', 'GERENTE', 'CAJERO', 'MESERO'].includes(u.rol) &&
      u.permisos?.pedidos !== false) ||
    (u.rol === 'COCINA' && u.permisos?.kds !== false))
export const statusQuery = (input) =>
  /^(?:ya |yo |el |la |lo |ya lo )*(?:termine|entregue|list[oa]|empece|inicie|entregado|preparando|marcar listo|empezar|iniciar|terminamos|entregamos|finalice)\b/.test(
    clean(input),
  )
