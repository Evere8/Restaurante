// Comportamiento compartido entre servidor, carta y caja.
export const methods = {
  TARJETA_DEBITO: 'Tarjeta de débito',
  TARJETA_CREDITO: 'Tarjeta de crédito',
  QR: 'QR',
  EFECTIVO: 'Efectivo',
}
export const uuid = (x) => typeof x === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x)
export class SalonError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
export function check(ok, message = 'Revisá los datos ingresados.', status = 400) {
  if (!ok) throw new SalonError(message, status)
}
export function trim(x, n = 80) {
  return typeof x === 'string'
    ? x
        .replace(/[\u0000-\u001f]+/g, ' ')
        .trim()
        .slice(0, n)
    : ''
}
export function label(value) {
  const n = trim(value, 33).replace(/\s+/g, ' ').toUpperCase()
  check(/^[\p{L}\d][\p{L}\d _.-]{0,31}$/u.test(n), 'Usá un número o un nombre corto para la mesa.')
  return n
}
export function socials(data) {
  const hosts = {
    maps: [
      'maps.app.goo.gl',
      'g.page',
      'search.google.com',
      'maps.google.com',
      'maps.google.com.py',
      'www.google.com',
      'www.google.com.py',
      'google.com',
      'google.com.py',
      'goo.gl',
    ],
    instagram: ['instagram.com', 'www.instagram.com'],
    facebook: ['www.facebook.com', 'facebook.com', 'm.facebook.com', 'fb.com'],
  }
  const result = {}
  for (const [key, allowed] of Object.entries(hosts)) {
    const val = trim(data?.[key], 1500)
    if (!val) {
      result[key] = ''
      continue
    }
    let u
    try {
      u = new URL(val)
    } catch {}
    check(
      u?.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        !u.port &&
        allowed.includes(u.hostname) &&
        (key !== 'maps' ||
          !['google.com', 'google.com.py', 'www.google.com', 'www.google.com.py', 'goo.gl'].includes(
            u.hostname,
          ) ||
          u.pathname.startsWith('/maps')),
      'Revisá el enlace de ' + key + '. Pegá la URL completa que empieza por https://',
    )
    result[key] = u.href
  }
  return result
}
export function bill(data) {
  check(Object.hasOwn(methods, data.metodo), 'Elegí cómo vas a pagar.')
  const ruc = data.factura ? trim(data.ruc, 24).replace(/[. ]/g, '') : null
  const razon = data.factura ? trim(data.razon, 110) : null
  if (data.factura)
    check(
      /^\d{3,14}(-\d)?$/.test(ruc) && razon.length > 1,
      'Ingresá tu RUC o cédula y el nombre para la factura.',
    )
  return { metodo: data.metodo, ruc, razon }
}
export function checkoutDefaults(request) {
  if (!request || !Object.hasOwn(methods, request.metodo)) return {}
  return {
    metodo_pago: request.metodo,
    generar_factura: Boolean(request.ruc && request.razon),
    factura_nombre: request.razon || '',
    factura_ruc: request.ruc || '',
    generar_recibo: false,
  }
}
export function priceCart(accounts, products, promos, { preview = false } = {}) {
  check(
    Array.isArray(accounts) && accounts.length > 0 && accounts.length <= 12,
    'Revisá las cuentas del pedido.',
  )
  const menu = new Map(products.map((p) => [p.id, p]))
  return accounts.map((a) => {
    check(Array.isArray(a?.items) && a.items.length > 0 && a.items.length <= 60, 'Revisá tu carrito.')
    const items = []
    for (const entry of a.items) {
      check(entry && typeof entry.id === 'string')
      const { id, cantidad } = entry
      check(Number.isInteger(cantidad) && cantidad > 0 && cantidad <= 99, 'Cantidad inválida.')
      const combo = promos.find((p) => 'promo-' + p.id === id)
      const item = menu.get(id)
      check(item || combo, 'Se agotó un producto. Actualizá el menú.')
      const promo = item && promos.find((p) => p.promocion_items?.some((i) => i.menu_item_id === id))
      const dos = promo?.tipo_descuento === '2x1'
      const off = promo?.tipo_descuento === 'porcentaje' ? Number(promo.porcentaje_descuento) : 0
      const precio = combo
        ? Number(combo.precio_final)
        : off
          ? Math.round(item.precio_base * (1 - off / 100))
          : Number(item.precio_base)
      check(Number.isFinite(precio) && precio >= 0, 'Revisá el precio con el mesero.')
      const note = trim(entry.comentario, 100)
      const nombre =
        trim((combo || item).nombre, 120) +
        (off ? ' (-' + off + '%)' : dos ? ' (2x1)' : '') +
        (note ? ' (' + note + ')' : '')
      items.push({
        id: item?.id || null,
        nombre,
        precio,
        cantidad: dos ? Math.ceil(cantidad / 2) : cantidad,
      })
      if (dos && cantidad >= 2)
        items.push({
          id: item.id,
          nombre: nombre + ' · sin cargo',
          precio: 0,
          cantidad: Math.floor(cantidad / 2),
        })
    }
    const total = items.reduce((s, i) => s + i.cantidad * i.precio, 0)
    check(
      preview || (Number.isFinite(a.total) && Math.round(total * 100) === Math.round(a.total * 100)),
      'Cambió el precio de tu pedido. Actualizá el menú antes de enviarlo.',
      409,
    )
    return { nombre: trim(a.nombre, 50), items }
  })
}
export function tableURL(origin, restaurant, token) {
  return origin + '/delivery/' + encodeURIComponent(restaurant) + '?t=' + encodeURIComponent(token)
}
export function canManage(user) {
  return Boolean(
    user && ['ADMIN', 'GERENTE', 'DESARROLLADOR'].includes(user.rol) && user.permisos?.menu !== false,
  )
}
export function canReport(user) {
  return Boolean(
    user &&
    (['ADMIN', 'GERENTE', 'DESARROLLADOR'].includes(user.rol) || user.permisos?.reportes === true) &&
    user.permisos?.reportes !== false,
  )
}
export async function salon(action, payload = {}, signal) {
  const res = await fetch('/api/salon', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, action }),
    cache: 'no-store',
    signal,
  })
  let data
  try {
    data = await res.json()
  } catch {
    throw new SalonError('Se perdió la conexión. Intentá de nuevo.', 503)
  }
  if (!res.ok) throw new SalonError(data.error || 'No se pudo completar la operación.', res.status)
  return data
}
