// En guaraníes se puede escribir 5000 o 5.000. Nunca interpretar 5.50 como 550.
export function parseTip(input, currency) {
  const value = input.trim()
  if (!value) return 0
  const guaranies = currency === 'PYG'
  const pattern = guaranies
    ? /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/
    : /^\d+(?:[.,]\d{1,2})?$/
  if (!pattern.test(value)) return null
  const amount = Number(guaranies ? value.replaceAll('.', '') : value.replace(',', '.'))
  return amount < 100000000 ? amount : null
}

export function roundAmount(amount, currency) {
  const scale = currency === 'PYG' ? 1 : 100
  return Math.round((amount + Number.EPSILON) * scale) / scale
}

// orders.total representa la venta neta. La propina se cobra aparte del consumo.
export function collectedAmount(order) {
  return (Math.round(Number(order.total) * 100) + Math.round(Number(order.propina ?? 0) * 100)) / 100
}

export function checkoutAmounts(subtotal, coupon, tipInput, currency) {
  const price = Number(subtotal)
  const discount = coupon?.tipo === 'PORCENTAJE'
    ? price * Number(coupon.valor) / 100
    : Number(coupon?.valor ?? 0)
  const total = roundAmount(Math.max(0, price - discount), currency)
  const tip = parseTip(tipInput, currency)
  return {
    total,
    discount: roundAmount(price - total, currency),
    tip,
    due: tip === null ? null : collectedAmount({ total, propina: tip })
  }
}

// En instalaciones sin orders.propina se usa el detalle del pago, como en MIXTO.
// Se guardan importes sin separadores de miles. En MIXTO el efectivo va primero.
// Incluso con tres importes de 8 enteros y 2 decimales cabe en varchar(50).
export function paymentFields(form, tip, hasTipColumn, formatCurrency) {
  const inline = !hasTipColumn && tip > 0
  let method = form.metodo_pago
  if (method === 'MIXTO') {
    const cash = Number(form.monto_efectivo)
    const card = Number(form.monto_tarjeta)
    const detail = `MIXTO (Ef: ${formatCurrency(cash)} + QR/Tar: ${formatCurrency(card)})`
    method = inline || detail.length > 50 ? `MIXTO(${cash}+${card})` : detail
  }
  if (inline) method += ` Propina:${tip}`
  return hasTipColumn ? { metodo_pago: method, propina: tip } : { metodo_pago: method }
}

const paymentWithTip = /^([A-Z_]+|MIXTO\(\d+(?:\.\d+)?\+\d+(?:\.\d+)?\)) Propina:(\d{1,8}(?:\.\d{1,2})?)$/
const compactMixed = /^MIXTO\((\d+(?:\.\d+)?)\+(\d+(?:\.\d+)?)\)$/

export function readPaidOrder(order, formatCurrency) {
  const detail = paymentWithTip.exec(order.metodo_pago)
  const method = detail ? detail[1] : order.metodo_pago
  const mixed = compactMixed.exec(method)
  if (!detail && !mixed) return order
  return {
    ...order,
    metodo_pago: mixed
      ? `MIXTO (Ef: ${formatCurrency(Number(mixed[1]))} + QR/Tar: ${formatCurrency(Number(mixed[2]))})`
      : method,
    // Si se agrega la columna más adelante, los cobros anteriores siguen visibles.
    propina: Number(order.propina) || Number(detail?.[2] ?? 0)
  }
}
