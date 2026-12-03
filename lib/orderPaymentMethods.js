export const checkoutPaymentMethods = [
  { value: 'EFECTIVO', label: 'Efectivo' },
  { value: 'TARJETA_DEBITO', label: 'Tarjeta de débito' },
  { value: 'TARJETA_CREDITO', label: 'Tarjeta de crédito' },
  { value: 'TRANSFERENCIA', label: 'Transferencia' },
  { value: 'QR', label: 'QR' },
  { value: 'MIXTO', label: 'Mixto' },
  { value: 'YA_PAGADO', label: 'Ya pagado' }
]

export const quickPaymentMethods = ['TARJETA_DEBITO', 'TARJETA_CREDITO', 'QR', 'EFECTIVO']

export function paymentMethodLabel(method) {
  // Los pagos mixtos ya cerrados incluyen los importes en el valor guardado.
  return checkoutPaymentMethods.find(({ value }) => value === method)?.label ?? method
}

export function paidOrderLabel(method) {
  return method === 'YA_PAGADO' ? 'Ya pagado' : `Ya pagado · ${paymentMethodLabel(method)}`
}
