import test from 'node:test'
import assert from 'node:assert/strict'
import {
  tableURL,
  canManage,
  canReport,
  priceCart,
  label,
  bill,
  socials,
  checkoutDefaults,
} from '../lib/salon.mjs'
import { parseReport, interval, localDay, menuQuery, summary } from '../lib/voz.mjs'
const today = '2026-12-30'
const products = [
  { id: 'a', nombre: 'Lomito', precio_base: 35000 },
  { id: 'b', nombre: 'Chipa guazú', precio_base: 14000 },
  { id: 'c', nombre: 'Hamburguesa', precio_base: 30000 },
  { id: 'd', nombre: 'Agotado', precio_base: 100, disponible: false },
]
test('Fechas escritas, dictadas, relativas e intervalos', () => {
  assert.deepEqual(parseReport('Mostrame las ventas de ayer', today), {
    start: '2026-12-29',
    end: '2026-12-29',
    type: 'ventas',
  })
  for (const s of ['ventas del 15/3/2026', 'reporte del quince de marzo de dos mil veintiséis', '2026-03-15'])
    assert.equal(parseReport(s, today).start, '2026-03-15')
  assert.equal(parseReport('Productos del 4 al 25 de octubre', today).end, '2026-10-25')
  assert.equal(parseReport('informe del mes pasado', '2024-03-20').end, '2024-02-29')
  assert.equal(parseReport('esta semana', today).start, '2026-12-28')
  assert.equal(parseReport('ayer', '2026-01-01').start, '2025-12-31')
})
test('Sin inferir un día falso', () => {
  for (const s of [
    '31/02/2026',
    '01/00/2026',
    '34 de diciembre',
    'el 0',
    'lo que sea',
    'del 20 al 12 de mayo',
  ])
    assert.throws(() => parseReport(s, today))
})
test('Inicio y límite exclusivo en Asunción', () => {
  assert.deepEqual(interval(today, today), ['2026-12-30T03:00:00.000Z', '2026-12-31T03:00:00.000Z'])
  assert.equal(localDay(new Date('2026-12-30T02:59:59.999Z')), '2026-12-29')
})
test('Precios, filtros, preguntas frecuentes y agotados', () => {
  assert.deepEqual(
    menuQuery('¿Cuáles son los más económicos?', products).list.map((p) => p.id),
    ['b', 'c', 'a'],
  )
  assert.deepEqual(
    menuQuery('¿Qué tienen hasta treinta mil guaraníes?', products).list.map((p) => p.id),
    ['b', 'c'],
  )
  assert.equal(menuQuery('Cuánto cuesta la chipa guazu', products).list[0].id, 'b')
  assert.deepEqual(
    menuQuery('menos de 30.000', products).list.map((p) => p.id),
    ['b'],
  )
  assert.deepEqual(
    menuQuery('¿Cuáles son los platos más vendidos?', products, ['c', 'b', 'a']).list.map((p) => p.id),
    ['c', 'b', 'a'],
  )
  assert.equal(menuQuery('más vendidos', products).list.length, 0)
})
test('El ranking nunca se sustituye por destacados', () => {
  assert.deepEqual(
    menuQuery('más pedidos', products, ['gone', 'b', 'd']).list.map((p) => p.id),
    ['b'],
  )
})
test('Ventas, propinas y detalle de pago histórico', () => {
  const r = summary(
    [
      {
        fecha_pago: '2026-12-30T19:10:00Z',
        total: 35000,
        metodo_pago: 'QR Propina:2000',
        order_items: [{ nombre_item_snapshot: 'Lomito', cantidad: 1 }],
      },
      {
        fecha_pago: '2026-12-30T19:30:00Z',
        total: 35000,
        metodo_pago: 'EFECTIVO',
        propina: 5000,
        order_items: [{ nombre_item_snapshot: '🆕 Lomito', cantidad: 1 }],
      },
    ],
    true,
  )
  assert.equal(r.total, 70000)
  assert.equal(r.tips, 7000)
  assert.equal(r.tickets, 2)
  assert.deepEqual(r.periods, [['16:00', 70000]])
  assert.deepEqual(r.tipPeriods, [['16:00', 7000]])
  assert.deepEqual(r.products, [['Lomito', 2]])
})
test('Preguntas naturales del salón y gráfico de propinas', () => {
  assert.equal(parseReport('Mostrame las propinas de ayer', today).type, 'propinas')
  assert.equal(menuQuery('Qué tienen hasta treinta y cinco mil', products).list.length, 3)
  assert.equal(menuQuery('¿Cuáles son los más vendidos del restaurante?', products, ['c']).list[0].id, 'c')
})
test('Un QR por local y mesa', () => {
  assert.notEqual(tableURL('https://a.test', 'r', 'x'), tableURL('https://a.test', 'r', 'y'))
  assert.notEqual(tableURL('https://a.test', 'r', 'x'), tableURL('https://a.test', 'b', 'x'))
  assert.equal(label('  Patio   12  '), 'PATIO 12')
  assert.throws(() => label('<script>'))
})
test('No admitir sitios ajenos en las redes', () => {
  assert.equal(socials({ maps: 'https://g.page/r/local/review' }).instagram, '')
  for (const v of ['javascript:alert(1)', 'https://instagram.com.ejemplo.org', 'https://example.org'])
    assert.throws(() => socials({ instagram: v }))
})
test('Factura opcional con CI o RUC y método de pago sin cambiar estado', () => {
  const i = bill({ factura: true, ruc: '1.234.567-8', razon: 'Prueba', metodo: 'TARJETA_CREDITO' })
  assert.equal(checkoutDefaults(i).factura_ruc, '1234567-8')
  assert.equal(checkoutDefaults(i).estado, undefined)
  assert.equal(bill({ factura: false, metodo: 'QR', ruc: '888888' }).ruc, null)
  assert.throws(() => bill({ factura: true, metodo: 'QR', ruc: '4' }))
  assert.throws(() => bill({ metodo: 'YA_PAGADO' }))
})
test('Roles y permisos explícitos', () => {
  assert.ok(canManage({ rol: 'ADMIN' }))
  assert.equal(canReport({ rol: 'ADMIN', permisos: { reportes: false } }), false)
  assert.equal(canManage({ rol: 'MESERO' }), false)
  assert.equal(canReport(undefined), false)
})
test('Carrito con promociones y líneas sin cargo', () => {
  const item = { id: 'a', cantidad: 3, precio: 1 }
  const promo = { tipo_descuento: '2x1', promocion_items: [{ menu_item_id: 'a' }] }
  const result = priceCart([{ items: [item], total: 70000 }], products, [promo])
  assert.deepEqual(
    result[0].items.map((x) => [x.precio, x.cantidad]),
    [
      [35000, 2],
      [0, 1],
    ],
  )
  assert.throws(() => priceCart([{ items: [item], total: 1 }], products, [promo]))
  assert.throws(() => priceCart([{ items: [{ id: 'z', cantidad: 1 }], total: 10 }], products, []))
})
test('Dos cuentas se cobran por separado', () => {
  const r = priceCart(
    [
      { nombre: 'Ana', items: [{ id: 'a', cantidad: 1 }], total: 35000 },
      { nombre: 'Luz', items: [{ id: 'c', cantidad: 1 }], total: 30000 },
    ],
    products,
    [],
  )
  assert.equal(r.length, 2)
  assert.equal(r[1].nombre, 'Luz')
})

test('Transcripciones en castellano y tolerancia a errores menores', () => {
  assert.equal(
    parseReport('Necesito un reporter en las ventas de ayer, por favor.', today).start,
    '2026-12-29',
  )
  assert.equal(menuQuery('¿Cuáles son los pratos más económicos?', products).list[0].nombre, 'Chipa guazú')
  assert.equal(menuQuery('Cuánto cuesta el lomitto', products).list[0].nombre, 'Lomito')
})

import { iniciarCaptura, prepararMuestras } from '../lib/capturaVoz.mjs'
test('Un descuento interno no es una compra y los extras no encabezan las recomendaciones', () => {
  const items = [
    { id: 'x', nombre: 'Descuento corporativo', precio_base: -5000 },
    { id: 'y', nombre: 'Extra hielo', precio_base: 1000 },
    { id: 'z', nombre: 'Leche', precio_base: 700, subcategory: { nombre: 'Agregados' } },
    { id: 'a', nombre: 'Agua mineral', precio_base: 5000 },
  ]
  assert.deepEqual(
    menuQuery('Más económicos', items).list.map((o) => o.id),
    ['a'],
  )
  assert.deepEqual(
    menuQuery('Más vendidos', items, ['x', 'y', 'z', 'a']).list.map((o) => o.id),
    ['a'],
  )
  assert.deepEqual(
    menuQuery('Extra hielo', items).list.map((o) => o.id),
    ['y'],
  )
  assert.throws(() => priceCart([{ items: [{ id: 'x', cantidad: 1 }], total: -5000 }], items, []))
})
test('Distinguir ventas de productos y reconocer el punto final del dictado', () => {
  assert.equal(parseReport('Mostrame cuánto se ha vendido ayer.', today).type, 'ventas')
  assert.equal(parseReport('Lo más pedido de la semana.', today).type, 'productos')
  assert.equal(parseReport('Ventas de mayo.', today).start, '2026-05-01')
  assert.equal(parseReport('Ventas del doce de mayo.', today).start, '2026-05-12')
})
test('Se procesa el canal que sí tiene voz, aunque el primero esté mudo', () => {
  const silent = new Float32Array(16000),
    right = new Float32Array(16000).fill(0.015)
  assert.ok(prepararMuestras([silent, right])[0] > 0.2)
  assert.ok(right[0] < 0.02)
  assert.throws(() => prepararMuestras([silent]), /silencio/)
  assert.throws(() => prepararMuestras([new Float32Array(16000 * 31)]), /30 segundos/)
})
test('La copia de voz sobrevive a los errores del dictado, se cancela sin envío y nunca se consulta dos veces', async (t) => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved)
    else delete globalThis.navigator
    delete globalThis.window
    delete globalThis.MediaRecorder
  })
  let stopCount = 0,
    active
  class Recorder {
    constructor(stream) {
      this.stream = stream
      this.mimeType = 'audio/webm'
    }
    start() {
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob(['nota de prueba']) })
        this.onstop?.()
      })
    }
  }
  class Dictado {
    constructor() {
      active = this
    }
    start() {}
    abort() {}
    stop() {
      this.onend?.()
    }
  }
  globalThis.MediaRecorder = Recorder
  globalThis.window = { isSecureContext: true, MediaRecorder: Recorder, SpeechRecognition: Dictado }
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => {
          const track = {
            stop() {
              stopCount++
            },
          }
          return { getAudioTracks: () => [track], getTracks: () => [track] }
        },
      },
    },
  })
  const later = () => new Promise((r) => setTimeout(r, 1))
  for (const mode of [
    'network',
    'language-not-supported',
    'audio-capture',
    'aborted',
    'no-speech',
    'end',
    'final',
    'cancel',
  ]) {
    const events = []
    const c = iniciarCaptura({
      onReady: () => {},
      onLevel: () => {},
      onText: (t) => events.push(t),
      onAudio: (f) => events.push(f.size),
      onError: (e) => events.push(e),
    })
    await later()
    if (mode === 'cancel') c.cancel()
    else if (mode === 'end') active.onend()
    else if (mode === 'final') {
      const row = [{ transcript: 'Ventas de hoy' }]
      row.isFinal = true
      active.onresult({ results: [row] })
    } else active.onerror({ error: mode })
    active.onend?.()
    c.send()
    c.send()
    await later()
    assert.deepEqual(events, mode === 'cancel' ? [] : mode === 'final' ? ['Ventas de hoy'] : [14], mode)
    c.cancel()
  }
  assert.equal(stopCount, 8)
})
