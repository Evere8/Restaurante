import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  orderDraft,
  quote,
  voiceRights,
  checkDraft,
  invoiceQuery,
  matchName,
  reportQuery,
  filterSales,
  voiceIntent,
} from '../lib/accionesVoz.mjs'
const menu = [
  { id: randomUUID(), nombre: 'Café con leche', precio_base: 14000 },
  { id: randomUUID(), nombre: 'Marmolada', precio_base: 8000 },
]
const example =
  'Créame un pedido con un café con leche y una marmolada a nombre de Juan Pérez, ya pagó en efectivo y colócalo en pedidos, preparación'
const owner = { rol: 'ADMIN' }
const today = '2026-12-31'
test('El asistente separa los pedidos, las consultas de ventas y las reimpresiones', () => {
  assert.equal(voiceIntent(example), 'order')
  assert.equal(voiceIntent('¿cuánto se vendió y cuáles fueron los productos más vendidos?'), 'report')
  assert.equal(voiceIntent('reimprimir la factura de Ana'), 'invoice')
  assert.throws(() => voiceIntent('cancelar el pedido de Luis'))
})
test('El dictado indica lo pagado, pero no inventa una mesa', () => {
  const d = orderDraft(example, menu)
  assert.equal(d.name, 'Juan Pérez')
  assert.equal(d.method, 'EFECTIVO')
  assert.equal(d.estado, 'PREPARANDO')
  assert.equal(d.tipo, '')
  assert.deepEqual(
    d.lines.map((i) => i.id),
    menu.map((i) => i.id),
  )
  assert.equal(quote(d.lines, menu, []).total, 22000)
})
test('No confundir pago futuro, negado, incierto o parcial con dinero recibido', () => {
  for (const s of [
    'aún no pagó en efectivo',
    'va a pagar con QR',
    'no pagó en efectivo',
    'ya pagó en efectivo y QR',
    'ya pagó con tarjeta',
    'sin pagar',
    'pago parcial en efectivo',
  ])
    assert.equal(orderDraft('Pedido con un café para Luis ' + s, menu).method, '')
})
test('Dos variantes o una coincidencia incompleta requieren elección', () => {
  assert.equal(orderDraft('pedido con un café para Luz', menu).lines[0].id, '')
  assert.equal(
    orderDraft('pedido con una marmolada para Luz', [...menu, { ...menu[1], id: randomUUID() }]).lines[0].id,
    '',
  )
  const d = orderDraft('pedido con dos cafés y un té para Roberto en la mesa cuatro ya pagó con QR', menu)
  assert.equal(d.mesa, '4')
  assert.equal(d.name, 'Roberto')
  assert.equal(d.method, 'QR')
  assert.equal(d.lines[0].cantidad, 2)
})
test('Los precios son de carta y el 2x1 funciona al repetir líneas', () => {
  const id = menu[1].id
  const result = quote(
    [
      { id, cantidad: 1, precio: 1 },
      { id, cantidad: 1 },
    ],
    menu,
    [{ tipo_descuento: '2x1', promocion_items: [{ menu_item_id: id }] }],
  )
  assert.equal(result.total, 8000)
  assert.equal(result.items[1].precio, 0)
  for (const n of [0, -1, 1.1, 100]) assert.throws(() => quote([{ id, cantidad: n }], menu, []))
  assert.throws(() => quote([{ id: randomUUID(), cantidad: 1 }], menu, []))
})
test('Acciones con permisos independientes, confirmación de pedido y de pago', () => {
  const d = { ...orderDraft(example, menu), tipo: 'PARA_LLEVAR', key: randomUUID() }
  assert.throws(() => checkDraft(owner, d))
  assert.throws(() => checkDraft(owner, { ...d, confirmed: true }))
  Object.assign(d, { confirmed: true, received: true })
  checkDraft(owner, d)
  assert.throws(() => checkDraft({ ...owner, permisos: { pedidos: false } }, d))
  assert.throws(() => checkDraft({ ...owner, permisos: { cobro: false } }, d))
  assert.throws(() => checkDraft({ rol: 'MESERO' }, d))
  checkDraft({ rol: 'MESERO' }, { ...d, method: '' })
  assert.throws(() => checkDraft(owner, { ...d, estado: 'PAGADO' }))
  assert.deepEqual(voiceRights(null), { report: false, cash: false, order: false })
})
test('Búsqueda de comprobantes por nombre, sin elegir una persona automáticamente', () => {
  const now = new Date('2026-12-31T14:00:00Z')
  assert.deepEqual(
    invoiceQuery('Pasame la factura para poder volver a imprimir de Sofía Ruiz de ayer', now),
    { start: '2026-12-30', end: '2026-12-30', name: 'sofia ruiz' },
  )
  assert.equal(invoiceQuery('reimprimí la factura de Juan Pérez', now).start, '2026-10-31')
  assert.deepEqual(invoiceQuery('factura de Carlos del 5 de mayo', now), {
    name: 'carlos',
    start: '2026-05-05',
    end: '2026-05-05',
  })
  const row = { customers: { nombre: 'Juan Pérez' } }
  assert.ok(matchName(row, 'juan perez'))
  assert.ok(!matchName(row, 'juan peres'))
  assert.ok(matchName(row, 'juan peres', true))
  assert.ok(!matchName(row, 'Juan Gómez', true))
})
test('Filtros, top y comparaciones en hora de Paraguay', () => {
  const r = reportQuery('Compará las ventas de hoy con ayer', today)
  assert.equal(r.start, today)
  assert.equal(r.compare.start, '2026-12-30')
  for (const s of [
    'los 3 productos más vendidos esta semana',
    'los tres proyectos más vendidos esta semana',
  ]) {
    const top = reportQuery(s, today)
    assert.equal(top.limit, 3)
    assert.equal(top.start, '2026-12-28')
    assert.equal(top.type, 'productos')
  }
  assert.equal(reportQuery('¿a quién le vendí hoy?', today).type, 'clientes')
  assert.equal(reportQuery('cuánto le vendí a Pedro este mes', today).name, 'pedro')
  assert.equal(
    filterSales(
      [{ metodo_pago: 'MIXTO' }, { metodo_pago: 'EFECTIVO Propina:1234' }],
      reportQuery('ventas en efectivo hoy', today),
    ).length,
    1,
  )
})

test('Facturas por mes, nombres repetidos, año, mes antes o después del cliente', () => {
  const now = new Date('2026-12-31T14:00:00Z')
  const october = { name: 'lucia ceballos', start: '2026-10-01', end: '2026-10-31' }
  for (const q of [
    'Mostrame todas las facturas del mes de octubre de Lucía Ceballos',
    'Muéstrame las facturas de Lucía Lucía Ceballos en el mes de octubre',
    'Quiero que me muestres todas las facturas de Lucía Ceballos correspondientes a octubre de 2026',
    'Pasame las facturas de octubre del 2026 de Lucía Ceballos',
  ]) {
    assert.equal(voiceIntent(q), 'invoice')
    assert.deepEqual(invoiceQuery(q, now), october)
  }
  const transcribed = invoiceQuery('Las facturas de Lucía Lucía Zeballos en el mes de octubre', now)
  assert.deepEqual(transcribed, { ...october, name: 'lucia zeballos' })
  const person = { factura_nombre: 'Lucía Ceballos' }
  assert.ok(!matchName(person, transcribed.name))
  assert.ok(matchName(person, transcribed.name, true))
  assert.ok(!matchName({ customer_nombre: 'Mario Ceballos' }, transcribed.name, true))
  assert.deepEqual(invoiceQuery('facturas de octubre de Lucía Ceballos', new Date('2027-01-03T15:00Z')), october)
  assert.deepEqual(invoiceQuery('Facturas del mes de febrero de 2024', now), {
    name: '',
    start: '2024-02-01',
    end: '2024-02-29',
  })
  assert.throws(() => invoiceQuery('Facturas del 31 de febrero de 2026', now))
})
test('Una mesa dictada en plural no se usa como nombre del cliente', () => {
  const text = 'Crear un pedido con un café con leche para las mesas dos'
  const d = orderDraft(text, menu)
  assert.equal(voiceIntent(text), 'order')
  assert.equal(d.mesa, '2')
  assert.equal(d.name, '')
  assert.equal(d.tipo, 'SALA')
  assert.equal(d.lines[0].id, menu[0].id)
  assert.equal(orderDraft('Pedido con una marmolada para Lucía de la mesa 2', menu).name, 'Lucía')
  assert.equal(orderDraft('Pedido con una marmolada para las mesas dos y tres', menu).mesa, '')
  for (const q of ['agregar un pedido', 'nuevo pedido', 'creame un pedido para la mesa 4']) {
    assert.equal(voiceIntent(q), 'order')
    assert.deepEqual(orderDraft(q, menu).lines, [])
  }
  assert.throws(() => quote([], menu, []))
})
test('Un producto agregado manualmente conserva para llevar y el total con promoción', () => {
  const lines = orderDraft('pedido con un café con leche', menu).lines
  lines.push({ id: menu[1].id, cantidad: 2, para_llevar: true })
  const result = quote(lines, menu, [
    { tipo_descuento: '2x1', promocion_items: [{ menu_item_id: menu[1].id }] },
  ])
  assert.equal(result.total, 22000)
  assert.ok(result.items.slice(1).every((x) => x.nombre.startsWith('🥡 PARA LLEVAR - ')))
  assert.equal(result.items[0].nombre, 'Café con leche')
})
