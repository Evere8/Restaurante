import test from 'node:test'
import assert from 'node:assert/strict'
import { interpretar, transicion } from '../lib/vozEquipo.mjs'
import { administrar, coincide, contrasena, destinoPush } from '../lib/equipoServer.mjs'
const p = { nombre: 'José Manuel', mesa: '2', estado: 'PREPARANDO' }
const q = { ...p, nombre: 'Joselito', mesa: '12' }
test('mesero identifica nombre y mesa a la vez', () => {
  for (const texto of ['Ya terminé el pedido de José de la mesa dos', 'Listo José, mesa 2.']) {
    const a = interpretar(texto, [p, q])
    assert.deepEqual(a.matches, [p])
    assert.equal(a.destino, 'LISTO')
  }
  assert.equal(interpretar('Entregado el pedido de José de la mesa 2', [p, q]).destino, 'ENTREGADO')
  assert.equal(
    interpretar('ya empecé el pedido de la mesa dos', [{ ...p, estado: 'NUEVO' }]).destino,
    'PREPARANDO',
  )
})
test('sin sustituciones de clientes, negaciones ni acciones en serie', () => {
  for (const t of [
    'no está listo mesa dos',
    'entregado',
    'listo mesa 2 y mesa 12',
    'entregado mesa 12 de José',
    'entregado mesa 1',
    'está listo José?',
    'ya está pagado el pedido de José',
  ])
    assert.throws(() => interpretar(t, [p, q]))
  assert.equal(interpretar('listo mesa dos', [p, p]).matches.length, 2)
  for (const estado of ['PAGADO', 'NUEVO', 'PREPARANDO', 'CANCELADO'])
    assert.throws(() => transicion(p.estado, estado, 'x'))
})
test('permisos y horarios por enlace', async () => {
  for (const rol of ['MESERO', 'GERENTE', 'COCINA', 'CAJERO'])
    await assert.rejects(administrar(null, { action: 'teamCreate' }, { rol }), /administración/)
  for (const desde of ['27:00', '07:62', '16:00', undefined])
    await assert.rejects(
      administrar(null, { action: 'teamShift', desde, hasta: '16:00' }, { rol: 'ADMIN' }),
      /hora/,
    )
  const pass = 'prueba-aislada'
  const key = await contrasena(pass)
  assert.ok(await coincide(pass, key))
  assert.equal(await coincide(pass + 'x', key), false)
  assert.notEqual(await contrasena(pass), key)
})
test('solo proveedores push permitidos', () => {
  const keys = { auth: 'b'.repeat(22), p256dh: 'a'.repeat(87) }
  for (const endpoint of ['https://fcm.googleapis.com/x', 'https://web.push.apple.com/x'])
    assert.ok(destinoPush({ keys, endpoint }))
  for (const endpoint of [
    'http://fcm.googleapis.com',
    'https://example.com',
    'https://web.push.apple.com.example.com',
    'https://127.0.0.1',
  ])
    assert.equal(destinoPush({ keys, endpoint }), false)
})
