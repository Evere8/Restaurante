// Historial de dos meses calendario, tomando la fecha de cobro en Paraguay.
// Los registros antiguos sin fecha de pago conservan la fecha de creación como respaldo.
const localParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Asuncion', year: 'numeric', month: '2-digit', day: '2-digit'
})

export function paidHistoryStart(now = new Date()) {
  const parts = Object.fromEntries(localParts.formatToParts(now).map(({type, value}) => [type, value]))
  const target = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 3, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  const day = Math.min(Number(parts.day), lastDay)
  // Paraguay usa UTC−03 en el período soportado por este historial.
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day, 3)).toISOString()
}

export async function fetchPaidHistory(client, restaurantId, now = new Date(), pageSize = 250) {
  if (!restaurantId || !Number.isSafeInteger(pageSize) || pageSize < 1) throw new Error('Historial inválido')
  const start = paidHistoryStart(now)
  const unique = new Map()
  let offset = 0
  while (true) {
    const { data, error } = await client.from('orders')
      .select('*, order_items(*), customers(nombre, telefono, ruc)')
      .eq('restaurant_id', restaurantId)
      .eq('estado', 'PAGADO')
      .or(`fecha_pago.gte.${start},and(fecha_pago.is.null,created_at.gte.${start})`)
      .order('fecha_pago', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    if (!Array.isArray(data)) throw new Error('Respuesta de historial inválida')
    if (!data.length) break
    const before = unique.size
    for (const order of data) unique.set(order.id, order)
    if (unique.size === before) throw new Error('No se pudo avanzar en la paginación')
    offset += data.length
  }
  return [...unique.values()]
}
