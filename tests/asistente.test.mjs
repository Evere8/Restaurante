import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chooseSpeech,
  clearSpeech,
  followUp,
  designIntent,
  ownerAI,
  activePromo,
  promoNote,
  validDesign,
  updatedLayout,
  wave64,
} from '../lib/asistente.mjs'
import { hear, unpackWave, customScreen, interpretAI, schedulePromo } from '../lib/asistenteServer.mjs'
import { chartQuery, chartRange } from '../lib/vozTablero.mjs'
import { choices, orderDraft, invoiceQuery, matchName } from '../lib/accionesVoz.mjs'
import { randomUUID } from 'node:crypto'
const owner = { id: randomUUID(), rol: 'ADMIN' },
  staff = { id: randomUUID(), rol: 'MESERO' }
const local = randomUUID()
test('Voz paraguaya, repeticiones y alternativas sin borrar las cantidades', () => {
  assert.equal(
    clearSpeech('Facturas de Ana Ana y un embeju con chipa guazú'),
    'Facturas de Ana y un mbejú con chipa guasu',
  )
  assert.equal(clearSpeech('no no pagó dos dos en cu erre'), 'no no pagó dos dos en QR')
  assert.equal(clearSpeech('para las mesas dos'), 'para la mesa dos')
  const res = chooseSpeech([
    [
      { transcript: 'con un beso', confidence: 0.78 },
      { transcript: 'con un café', confidence: 0.76 },
    ],
  ])
  assert.equal(res.text, 'con un café')
  assert.equal(res.low, true)
  assert.equal(
    chooseSpeech([[{ transcript: 'caja', confidence: 0.93 }], [{ transcript: 'de ayer', confidence: 0.94 }]])
      .text,
    'caja de ayer',
  )
})
test('El dictado de «mostrame» separado no se confunde con el cliente de la factura', () => {
  const now = new Date('2026-12-31T14:00:00Z')
  for (const start of ['Vostra me', 'Vostrame', 'Mostrá me', 'Bostrame', 'Muestra me']) {
    const text = clearSpeech(start + ' todas las facturas del mes de octubre de Lucía Seballos.')
    assert.equal(text, 'Mostrame todas las facturas del mes de octubre de Lucía Seballos.')
    const range = invoiceQuery(text, now)
    assert.deepEqual(range, { name: 'lucia seballos', start: '2026-10-01', end: '2026-10-31' })
    assert.ok(matchName({ factura_nombre: 'Lucía Ceballos' }, range.name, true))
    assert.ok(!matchName({ factura_nombre: 'Lucía Ceballos' }, range.name))
  }
  assert.equal(clearSpeech('Pedido para Vostra Me'), 'Pedido para Vostra Me')
  assert.equal(clearSpeech('No me cobres la mesa dos'), 'No me cobres la mesa dos')
  assert.equal(clearSpeech('“Mostra me las ventas de ayer.”'), 'Mostrame las ventas de ayer.')
})
test('Marmolada con sílaba extra conserva la cantidad, la mesa y el estado de pago', () => {
  const menu = [{ id: randomUUID(), nombre: 'Marmolada' }]
  const text = clearSpeech('Creame un pedido con dos marromoladas para la mesa dos, no pagó.')
  const draft = orderDraft(text, menu)
  assert.equal(draft.mesa, '2')
  assert.equal(draft.method, '')
  assert.equal(draft.lines.length, 1)
  assert.equal(draft.lines[0].id, menu[0].id)
  assert.equal(draft.lines[0].cantidad, 2)
  assert.equal(clearSpeech('Factura de Marromolada'), 'Factura de Marromolada')
})
test('Las sugerencias fonéticas nunca fijan un producto que no se dictó con exactitud', () => {
  const m = [
    { id: randomUUID(), nombre: 'Empanada de carne' },
    { id: randomUUID(), nombre: 'Marmolada' },
  ]
  assert.equal(choices('marmulada', m)[0].id, m[1].id)
  assert.equal(orderDraft('pedido con una marmulada', m).lines[0].id, '')
})
test('Memoria de consulta de lectura, sin repetir acciones', () => {
  const invoice = { input: 'facturas de Luz en octubre', name: 'luz', kind: 'invoice' }
  assert.equal(followUp('¿Y en noviembre?', invoice), 'Facturas de luz de noviembre')
  assert.equal(followUp('y ayer', { kind: 'order', input: 'pedido de Luz' }), 'y ayer')
  assert.equal(followUp('y hoy', { kind: 'status', input: 'entregado pedido mesa 2' }), 'y hoy')
  assert.equal(
    followUp('¿Y los productos?', { kind: 'report', input: 'ventas de ayer' }),
    'los productos ayer',
  )
})
test('Módulos, diseños y promociones se interpretan como propuestas acotadas', () => {
  assert.deepEqual(designIntent('Mové los productos más vendidos arriba'), { type: 'rank', first: true })
  assert.deepEqual(designIntent('Creame una sección para controlar los gastos de limpieza'), {
    type: 'expenses',
    filter: 'limpieza',
  })
  assert.deepEqual(designIntent('Cambiame el diseño de la pantalla de pedidos'), {
    type: 'orders',
    layout: 'compact',
  })
  assert.equal(designIntent('Creame una promoción del 20 % para los viernes').day, '5')
  assert.equal(designIntent('No me crees una promoción de 30%'), null)
  const module = designIntent('Creame una sección de reparaciones')
  assert.equal(module.type, 'module')
  const layout = updatedLayout({}, module, 'one')
  assert.equal(layout.modules[0].id, 'one')
  assert.throws(() => updatedLayout(layout, module, 'two'))
  assert.throws(() => validDesign({ ...module, fields: [{ kind: 'script', label: 'fn' }] }))
  assert.throws(() => validDesign({ type: 'sql' }))
})
test('El horario de promociones corresponde al día de Paraguay', () => {
  const p = { motivo: promoNote(5) }
  assert.equal(activePromo(p, new Date('2027-01-01T02:59:59Z')), false)
  assert.equal(activePromo(p, new Date('2027-01-01T03:00:00Z')), true)
  assert.equal(activePromo(p, new Date('2027-01-02T03:00:00Z')), false)
  assert.equal(activePromo({ motivo: 'Especial de la casa' }), true)
})
test('Personal y gerente no pueden crear pantallas ni descuentos por voz', async () => {
  for (const u of [staff, { rol: 'GERENTE' }, { rol: 'ADMIN', permisos: { configuracion: false } }]) {
    assert.equal(ownerAI(u), false)
    await assert.rejects(customScreen({}, { action: 'applyDesign', local, confirmed: true }, u), {
      status: 403,
    })
    await assert.rejects(schedulePromo({}, { local, confirmed: true }, u), { status: 403 })
  }
  await assert.rejects(customScreen({}, { action: 'applyDesign', local }, owner), /Confirmá/)
  await assert.rejects(schedulePromo({}, { local }, owner), /Revisá/)
})
test('Se valida duración y formato WAV antes de enviar a la IA', () => {
  const audio = wave64(new Float32Array(16000))
  assert.equal(unpackWave(audio), audio)
  assert.throws(() => unpackWave(wave64(new Float32Array(31 * 16000))))
  assert.throws(() => unpackWave('abc'))
  assert.throws(() => unpackWave('x'.repeat(audio.length)))
})
test('Solo se envía el audio y contexto de la carta, y la respuesta del modelo no puede cobrar ni cambiar estados', async () => {
  const old = process.env.VERCEL,
    fetch = globalThis.fetch
  process.env.VERCEL = '1'
  const req = { headers: new Headers({ 'x-vercel-oidc-token': 'test-only' }) }
  let calls = 0
  try {
    globalThis.fetch = async (url, opts) => {
      calls++
      const payload = JSON.parse(opts.body)
      if (url.endsWith('transcription-model')) {
        assert.equal(payload.providerOptions.openai.language, 'es')
        assert.ok(payload.providerOptions.openai.prompt.includes('Mbejú'))
        assert.ok(!opts.body.includes('cliente-privado'))
        return Response.json({ text: 'Ventas de ayer' })
      }
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ query: 'Entregué mesa dos' }) } }],
      })
    }
    const audio = wave64(new Float32Array(16000))
    assert.equal(
      (await hear(req, { audio, customer: 'cliente-privado' }, owner.id, [{ nombre: 'Mbejú' }])).text,
      'Ventas de ayer',
    )
    const a = await interpretAI(req, { input: 'qué pasó hoy' }, owner)
    assert.ok(!a.query && a.question)
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = fetch
    if (old == null) delete process.env.VERCEL
    else process.env.VERCEL = old
  }
})

test('Los gráficos por mes y sus seguimientos respetan los días del calendario', () => {
  const today = '2026-12-31'
  for (const [s, start, end] of [
    ['Gráfico de ventas de octubre', '2026-10-01', '2026-10-31'],
    ['Gráfico de ganancias de febrero de 2024', '2024-02-01', '2024-02-29'],
    ['Gráfico de ganancias del mes pasado', '2026-11-01', '2026-11-30'],
    ['Gráfico de ventas del 12 de mayo', '2026-05-12', '2026-05-12'],
  ]) {
    const chart = chartQuery(s)
    assert.ok(chart.daily)
    assert.deepEqual(chartRange(chart, today), [start, end])
  }
  const command = followUp('¿Y en noviembre?', {
    kind: 'chart',
    input: 'ventas del producto café con leche de octubre',
    metric: 'producto',
    product: 'café con leche',
  })
  const chart = chartQuery(command)
  assert.equal(chart.product, 'cafe con leche')
  assert.equal(chart.mode, 'preview')
  assert.deepEqual(chartRange(chart, today), ['2026-11-01', '2026-11-30'])
})
test('Facturas de octubre con seseo se ofrecen solo como sugerencia', () => {
  const q = invoiceQuery(
    'Mostrame todas las facturas del mes de octubre de Lucía Seballos.',
    new Date('2026-12-31T12:00:00Z'),
  )
  assert.equal(q.end, '2026-10-31')
  for (const name of ['Lucía Zeballos', 'Lucía Ceballos']) {
    assert.ok(!matchName({ factura_nombre: name }, q.name))
    assert.ok(matchName({ factura_nombre: name }, q.name, true))
  }
  assert.ok(!matchName({ factura_nombre: 'Lucía Sosa' }, q.name, true))
})
