import test from 'node:test'
import assert from 'node:assert/strict'
import { checkoutAmounts, collectedAmount, parseTip, paymentFields, readPaidOrder, roundAmount } from '../lib/checkoutAmounts.mjs'

test('Campo vacío o cero mantiene el importe original', () => {
  for (const input of ['', ' ', '0', '000']) {
    assert.deepEqual(checkoutAmounts('85000.00', null, input, 'PYG'), {
      total: 85000, tip: 0, due: 85000, discount: 0
    })
  }
})

test('Admite importes manuales con o sin puntos de miles en guaraníes', () => {
  for (const input of ['5000', ' 5.000 ']) {
    assert.deepEqual(checkoutAmounts(85000, null, input, 'PYG'), {
      total: 85000, tip: 5000, due: 90000, discount: 0
    })
  }
  assert.equal(parseTip('99.999.999', 'PYG'), 99999999)
})

test('No trunca importes inválidos ni permite cobrar con un total incorrecto', () => {
  for (const input of ['-1', '1e3', '10,5', '10.25', '1 000', '1..000', '1.23.456', 'abc', '100000000']) {
    const amounts = checkoutAmounts(85000, null, input, 'PYG')
    assert.equal(amounts.tip, null, input)
    assert.equal(amounts.due, null, input)
  }
})

test('El cupón porcentual descuenta solo del consumo y el vuelto incluye propina', () => {
  const amounts = checkoutAmounts('85000', { tipo: 'PORCENTAJE', valor: '10' }, '5000', 'PYG')
  assert.deepEqual(amounts, { total: 76500, discount: 8500, tip: 5000, due: 81500 })
  assert.equal(roundAmount(100000 - amounts.due, 'PYG'), 18500)
  assert.equal(roundAmount(60000 + 21500 - amounts.due, 'PYG'), 0)
})

test('Un cupón fijo que cubre toda la cuenta conserva la propina', () => {
  assert.deepEqual(checkoutAmounts(10000, { tipo: 'FIJO', valor: 11000 }, '1500', 'PYG'), {
    total: 0, discount: 10000, tip: 1500, due: 1500
  })
})

test('Cobrados suma una sola vez y admite ventas viejas y columnas numéricas como texto', () => {
  assert.equal(collectedAmount({ total: '72000' }), 72000)
  assert.equal(collectedAmount({ total: '72000.00', propina: '3500.00' }), 75500)
  assert.equal(collectedAmount({ total: 0.1, propina: 0.2 }), 0.3)
})

test('En monedas con centavos acepta ambos separadores y detecta si falta un centavo', () => {
  for (const currency of ['USD', 'EUR']) {
    for (const input of ['2.50', '2,50']) {
      const { due } = checkoutAmounts(10.1, null, input, currency)
      assert.equal(due, 12.6)
      assert.equal(roundAmount(10.1 + 2.49 - due, currency), -0.01)
    }
    assert.equal(parseTip('2,005', currency), null)
  }
})

const format = value => 'Gs ' + value.toLocaleString('es-PY')
test('Con columna se conserva el método original y la propina se guarda aparte', () => {
  const fields = paymentFields({ metodo_pago: 'TARJETA_DEBITO' }, 5000, true, format)
  assert.deepEqual(fields, { metodo_pago: 'TARJETA_DEBITO', propina: 5000 })
  assert.equal(collectedAmount(readPaidOrder({ ...fields, total: 85000 }, format)), 90000)
})

test('Sin columna se conserva el importe exacto al volver a abrir cada método de pago', () => {
  for (const method of ['TARJETA_DEBITO', 'TARJETA_CREDITO', 'TRANSFERENCIA', 'QR', 'EFECTIVO', 'YA_PAGADO', 'TARJETA']) {
    const form = { metodo_pago: method }
    assert.deepEqual(paymentFields(form, 0, false, format), { metodo_pago: method })
    for (const tip of [0.01, 5000, 99999999.99]) {
      const fields = paymentFields(form, tip, false, format)
      assert.ok(fields.metodo_pago.length <= 50)
      assert.equal('propina' in fields, false)
      const decoded = readPaidOrder({ ...fields, total: 85000 }, format)
      assert.deepEqual([decoded.metodo_pago, decoded.propina], [method, tip])
      assert.equal(collectedAmount(decoded), 85000 + tip)
    }
  }
})

test('El pago mixto preserva los dos importes y la propina dentro de 50 caracteres', () => {
  const form = { metodo_pago: 'MIXTO', monto_efectivo: '50000', monto_tarjeta: '40000' }
  const fields = paymentFields(form, 5000, false, format)
  assert.deepEqual(readPaidOrder(fields, format), { metodo_pago: 'MIXTO (Ef: Gs 50.000 + QR/Tar: Gs 40.000)', propina: 5000 })
  const max = paymentFields({ ...form, monto_efectivo: '99999999.99', monto_tarjeta: '99999999.99' }, 99999999.99, false, format)
  assert.equal(max.metodo_pago.length, 50)
  assert.equal(readPaidOrder(max, format).propina, 99999999.99)
})

test('No se duplican propinas al agregar la columna ni se modifican pagos históricos', () => {
  const previous = { metodo_pago: 'MIXTO (Ef: Gs 20.000 + QR/Tar: Gs 10.000)', total: 30000 }
  assert.equal(readPaidOrder(previous, format), previous)
  const before = { metodo_pago: 'QR Propina:4000', total: 30000 }
  for (const propina of [undefined, 0, '0.00', 4000]) {
    const order = readPaidOrder({ ...before, propina }, format)
    assert.equal(collectedAmount(order), 34000)
    assert.equal(collectedAmount(readPaidOrder(order, format)), 34000)
  }
})
