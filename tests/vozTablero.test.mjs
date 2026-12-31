import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canAdvance,
  statusQuery,
  chartQuery,
  chartRange,
  pending,
  series,
  routeFor,
  cashQuery,
} from '../lib/vozTablero.mjs'
import { reportQuery, orderDraft } from '../lib/accionesVoz.mjs'
const today = '2026-12-31'
test('Personalización en español, rangos mensuales, diarios y deshacer', () => {
  const c = chartQuery('Poné un cuadrito en la pantalla de inicio con puntitos de ganancias por mes')
  assert.equal(c.metric, 'ganancia')
  assert.equal(c.style, 'line')
  assert.equal(c.mode, 'pin')
  assert.deepEqual(chartRange(c, today), ['2026-01-01', today])
  assert.deepEqual(chartRange(chartQuery('ventas por mes de los últimos seis meses'), '2026-03-12'), [
    '2025-10-01',
    '2026-03-12',
  ])
  assert.deepEqual(chartRange(chartQuery('Gráfico de propinas de los últimos siete días'), today), [
    '2026-12-25',
    today,
  ])
  assert.equal(chartQuery('Poné los productos más vendidos en el dashboard').metric, 'productos')
  assert.equal(chartQuery('Quitá el cuadro de ventas').mode, 'remove')
  assert.equal(chartQuery('Deshacé el cambio del tablero').mode, 'undo')
  assert.throws(() => chartQuery('No cambies mi tablero de ventas'))
  assert.throws(() => chartQuery('ventas de los últimos 15 meses'))
  assert.equal(chartQuery('Creame un pedido con un café a nombre de Pedro, pagó con tarjeta'), null)
  assert.equal(routeFor('Abrime el stock'), '/stock')
  assert.equal(routeFor('Abrí javascript'), null)
})
test('Ganancia bruta usa días de Asunción, sin propinas y nunca sustituye costos desconocidos por cero', () => {
  const rows = [
    {
      fecha_pago: '2026-12-01T02:59:00Z',
      total: 20000,
      propina: 3000,
      order_items: [{ menu_item_id: 1, nombre_item_snapshot: 'Café', cantidad: 2 }],
    },
    {
      fecha_pago: '2026-12-01T03:00:00Z',
      total: 10000,
      order_items: [{ menu_item_id: 2, nombre_item_snapshot: 'Chipa', cantidad: 1 }],
    },
  ]
  const res = (metric) => series(rows, { metric }, new Map([[1, 4000]]), '2026-10-01', today)
  assert.deepEqual(
    res('ganancia').map((x) => x.value),
    [0, 12000, null],
  )
  assert.deepEqual(
    res('ventas').map((x) => x.value),
    [0, 20000, 10000],
  )
  assert.deepEqual(res('productos'), [
    { name: 'Café', value: 2 },
    { name: 'Chipa', value: 1 },
  ])
  assert.deepEqual(
    res('unidades').map((x) => x.value),
    [0, 2, 1],
  )
  assert.equal(reportQuery('Pasame el detalle de cobros de hoy', today).start, today)
})
test('Solo se proponen coincidencias entregadas, sin pago, y se respeta el cliente', () => {
  const q = cashQuery('Cobrá el pedido de José de la mesa dos en efectivo')
  assert.deepEqual(q, { name: 'jose', mesa: '2', method: 'EFECTIVO' })
  assert.equal(cashQuery('Haceme el cobro de la mesa tres con tarjeta de débito').method, 'TARJETA_DEBITO')
  assert.equal(cashQuery('Cobrarle a María con cu erre').method, 'QR')
  assert.equal(cashQuery('Detalle de cobros de hoy'), null)
  assert.throws(() => cashQuery('No cobres ni quiero cobrar la mesa 2'))
  assert.throws(() => cashQuery('Cobrame la mesa 2 y la mesa 3'))
  assert.throws(() => cashQuery('Cobrame 5000'))
  const row = { id: 'a', mesa: '2', estado: 'ENTREGADO', customer_nombre: 'José', total: 3000 }
  const found = pending(
    [
      row,
      { ...row, estado: 'LISTO' },
      { ...row, metodo_pago: 'EFECTIVO' },
      { ...row, mesa: '3' },
      { ...row, customer_nombre: 'Pedro' },
      { ...row, fecha_pago: 'ayer' },
    ],
    q,
    'local',
  )
  assert.equal(found.length, 1)
  assert.equal(found[0].id, 'a')
})
test('Voz de cocina y acceso limitado', () => {
  assert.equal(canAdvance({ rol: 'COCINA' }), true)
  assert.equal(canAdvance({ rol: 'COCINA', permisos: { kds: false } }), false)
  assert.equal(canAdvance({ rol: 'REPARTO' }), false)
  assert.equal(statusQuery('Ya terminé el pedido de José mesa dos'), true)
  assert.equal(statusQuery('No terminé el pedido'), false)
  assert.equal(
    orderDraft('Creame un pedido con una mar molada para Pedro', [{ nombre: 'Marmolada', id: 'abc' }])
      .lines[0].id,
    'abc',
  )
})

test('Filtro de producto y períodos relativos del dashboard', () => {
  const c = chartQuery('Poné un gráfico de ventas de café con leche por mes')
  assert.equal(c.product, 'cafe con leche')
  const row = {
    fecha_pago: '2026-12-15T12:00:00Z',
    order_items: [
      { cantidad: 2, nombre_item_snapshot: 'Café con leche' },
      { cantidad: 9, nombre_item_snapshot: 'Café negro' },
    ],
  }
  assert.equal(series([row], c, new Map(), '2026-12-01', today)[0].value, 2)
  assert.deepEqual(chartRange(chartQuery('Gráfico de ventas de esta semana'), today), ['2026-12-28', today])
  assert.equal(chartQuery('Gráfico de ventas de hoy').metric, 'ventas')
  assert.equal(cashQuery('Cobrá mesa 2 por transferencia').method, 'TRANSFERENCIA')
})
