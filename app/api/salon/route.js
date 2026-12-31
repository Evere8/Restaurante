import { NextResponse } from 'next/server'
import { createHash, randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import {
  SalonError,
  check,
  trim,
  label,
  uuid,
  bill,
  priceCart,
  socials,
  canManage,
  canReport,
} from '@/lib/salon.mjs'
import { interval, localDay, move, summary } from '@/lib/voz.mjs'

export const dynamic = 'force-dynamic'
const cookie = 'crm_sala'
const hash = (s) => createHash('sha256').update(s).digest('hex')
const unauthorized = 'Volvé a iniciar sesión para usar las funciones de salón.'
const setup = 'Falta habilitar el servicio de salón. Avisá al administrador.'
const opts = {
  sameSite: 'lax',
  httpOnly: true,
  path: '/api/salon',
  secure: process.env.NODE_ENV === 'production' && process.env.SALON_LOCAL !== '1',
}
const json = (data, status = 200) =>
  NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  })
async function read(query) {
  const { data, error } = await query
  if (error) {
    const msg = {
      QR_INVALIDO: 'El QR ya no está vigente. Pedile ayuda al mesero.',
      PEDIDO_INVALIDO: 'Pedido no disponible.',
      NO_ENTREGADO: 'Esperá a que el mesero marque tu pedido como entregado.',
      CUENTA_CERRADA: 'Ya se pidió la cuenta o cambió el pedido. Consultá al mesero.',
      CUENTA_ACTIVA: 'Ya hay un pedido abierto. Revisá su estado antes de continuar.',
    }[error.message]
    if (msg) throw new SalonError(msg, 409)
    if (['PGRST205', 'PGRST202', '42P01'].includes(error.code)) throw new SalonError(setup, 503)
    console.error('salon', error.code)
    throw new SalonError('No se pudo guardar o leer la información. Volvé a intentar.', 503)
  }
  return data
}
async function login(db, b) {
  check(
    typeof b.email === 'string' &&
      b.email.length <= 254 &&
      typeof b.password === 'string' &&
      b.password.length > 0 &&
      b.password.length < 512,
  )
  const u = await read(
    db
      .from('users')
      .select('id,nombre,email,password,rol,restaurant_id,permisos,restaurants(*)')
      .eq('email', b.email.trim())
      .eq('activo', true)
      .maybeSingle(),
  )
  check(
    u && u.password === b.password && (b.userType === 'DESARROLLADOR') === (u.rol === 'DESARROLLADOR'),
    'Revisá tu correo, contraseña y tipo de usuario.',
    401,
  )
  const { restaurants: restaurant, password, ...user } = u
  check(
    user.rol === 'DESARROLLADOR' || (restaurant?.activo && !restaurant.en_mantenimiento),
    'El restaurante no está disponible.',
    403,
  )
  const key = randomBytes(32).toString('hex')
  await read(db.from('salon_sesiones').insert({ huella: hash(key), usuario: user.id }))
  await db.from('users').update({ ultimo_login: new Date().toISOString() }).eq('id', user.id)
  const res = json({ user: { ...user, permisos: user.permisos || {} }, restaurant })
  res.cookies.set(cookie, key, { ...opts, maxAge: 86400 })
  return res
}
async function staff(db, session, b) {
  check(session, unauthorized, 401)
  const row = await read(
    db
      .from('salon_sesiones')
      .select(
        'usuario,users!inner(id,restaurant_id,rol,permisos,activo,restaurants!inner(activo,en_mantenimiento))',
      )
      .eq('huella', session)
      .gt('vence', new Date().toISOString())
      .maybeSingle(),
  )
  const user = row?.users
  check(
    user?.activo &&
      user.restaurants?.activo &&
      !user.restaurants.en_mantenimiento &&
      user.restaurant_id === b.local,
    unauthorized,
    401,
  )
  return user
}
const since = (n) => new Date(Date.now() - n * 3600000).toISOString()
async function sales(db, local, start, end, publicRank = false) {
  let from, to
  try {
    ;[from, to] = interval(start, end)
  } catch (e) {
    throw new SalonError(e.message)
  }
  const rows = []
  const fields = publicRank
    ? 'id,order_items(menu_item_id,cantidad)'
    : 'id,total,metodo_pago,fecha_pago,order_items(nombre_item_snapshot,cantidad)'
  let withTip = !publicRank
  for (let offset = 0; ; offset += 300) {
    const query = () =>
      db
        .from('orders')
        .select(fields + (withTip ? ',propina' : ''))
        .eq('restaurant_id', local)
        .eq('estado', 'PAGADO')
        .gte('fecha_pago', from)
        .lt('fecha_pago', to)
        .order('id')
        .range(offset, offset + 299)
    let page = await query()
    if (withTip && page.error?.code === '42703' && page.error.message.includes('propina')) {
      withTip = false
      page = await query()
    }
    const batch = await read(page)
    rows.push(...batch)
    if (batch.length < 300) break
  }
  if (!publicRank) return summary(rows, start === end)
  const counts = new Map()
  for (const o of rows)
    for (const i of o.order_items || [])
      if (i.menu_item_id) counts.set(i.menu_item_id, (counts.get(i.menu_item_id) || 0) + Number(i.cantidad))
  return [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}
async function track(db, local, digest) {
  const linked = await read(
    db
      .from('salon_visitas')
      .select(
        'pedido,orders!inner(id,restaurant_id,estado,mesa,total,nombre_cuenta,tipo,created_at,order_items(nombre_item_snapshot,cantidad,precio_unitario))',
      )
      .eq('restaurant_id', local)
      .eq('huella', digest)
      .order('creado')
      .order('pedido'),
  )
  const orders = linked
    .map((v) => v.orders)
    .filter((o) => o.restaurant_id === local && o.estado !== 'CANCELADO')
  if (!orders.length) return []
  const requests = await read(
    db
      .from('salon_avisos')
      .select('pedido,atendido')
      .eq('restaurant_id', local)
      .in(
        'pedido',
        orders.map((o) => o.id),
      ),
  )
  return orders.map((o) => {
    const notice = requests.find((a) => a.pedido === o.id)
    return { ...o, solicitud: notice ? (notice.atendido ? 'ATENDIDO' : 'ENVIADO') : null }
  })
}
const cache = new Map()
const attempts = new Map()
function limit(req, action) {
  const quota = { login: 25, order: 100, call: 80, bill: 80, ranking: 200, report: 60 }[action]
  if (typeof quota !== 'number') return
  const key =
    action + ':' + (req.headers.get('x-vercel-forwarded-for') || req.headers.get('x-real-ip') || 'local')
  const now = Date.now()
  if (attempts.size > 3000) attempts.clear()
  let entry = attempts.get(key)
  if (!entry || entry.until <= now) {
    entry = { n: 0, until: now + 60000 }
    attempts.set(key, entry)
  }
  check(++entry.n <= quota, 'Demasiados intentos. Esperá un minuto.', 429)
}
async function guest(db, b) {
  const { action, local, token, order } = b
  const rest = await read(
    db
      .from('restaurants')
      .select('id')
      .eq('id', local)
      .eq('activo', true)
      .eq('en_mantenimiento', false)
      .maybeSingle(),
  )
  check(rest, 'Restaurante no disponible.', 404)
  if (action === 'ranking') {
    const today = localDay(),
      hit = cache.get(local)
    if (hit?.day === today && hit.expire > Date.now()) return json(hit.data)
    const data = await sales(db, local, move(today, -29), today, true)
    if (cache.size >= 100) cache.clear()
    cache.set(local, { data, day: today, expire: Date.now() + 120000 })
    return json(data)
  }
  const digest = uuid(b.visit) ? hash(b.visit) : null
  if (action === 'track') {
    check(digest)
    return json(await track(db, local, digest))
  }
  check(token == null || uuid(token), 'QR inválido.')
  const table = token
    ? await read(
        db.from('salon_mesas').select('mesa').eq('restaurant_id', local).eq('token', token).maybeSingle(),
      )
    : null
  check(!token || table, 'Este QR no corresponde al local o se renovó. Pedí el actual.', 404)
  if (action === 'init') {
    const links = await read(
      db.from('salon_redes').select('maps,instagram,facebook').eq('restaurant_id', local).maybeSingle(),
    )
    return json({ mesa: table?.mesa || '', links: socials(links) })
  }
  if (action === 'call' || action === 'bill') {
    const invoice = action === 'bill'
    check(
      (!invoice && table && !order) || (uuid(order) && digest),
      'Escaneá el QR de tu mesa o abrí tu pedido.',
    )
    const data = invoice ? bill(b) : {}
    const state = await read(
      db.rpc('salon_avisar', {
        p_local: local,
        p_token: token || null,
        p_pedido: order || null,
        p_huella: digest,
        p_tipo: invoice ? 'CUENTA' : 'MOZO',
        p_metodo: data.metodo || null,
        p_ruc: data.ruc || null,
        p_razon: data.razon || null,
      }),
    )
    return json({ state })
  }
  check(action === 'order' && digest && uuid(b.key) && (!order || uuid(order)))
  const number = table?.mesa || label(b.mesa)
  const ids = [
    ...new Set(
      (Array.isArray(b.accounts) ? b.accounts : []).flatMap((a) =>
        Array.isArray(a?.items) ? a.items.map((i) => i?.id).filter(uuid) : [],
      ),
    ),
  ]
  check(ids.length <= 200)
  const [menu, promo] = await Promise.all([
    ids.length
      ? read(
          db
            .from('menu_items')
            .select('id,nombre,precio_base')
            .eq('restaurant_id', local)
            .eq('disponible', true)
            .in('id', ids),
        )
      : [],
    read(
      db
        .from('promociones')
        .select('id,nombre,precio_final,porcentaje_descuento,tipo_descuento,promocion_items(menu_item_id)')
        .eq('restaurant_id', local)
        .eq('activa', true),
    ),
  ])
  const accounts = priceCart(b.accounts, menu, promo)
  await read(
    db.rpc('salon_pedir', {
      p_local: local,
      p_huella: digest,
      p_clave: b.key,
      p_mesa: number,
      p_token: token || null,
      p_tipo: b.takeout ? 'PARA_LLEVAR' : 'SALA',
      p_cliente: trim(b.name),
      p_cuentas: accounts,
      p_ampliar: order || null,
    }),
  )
  return json(await track(db, local, digest))
}
async function team(db, b, session) {
  const u = await staff(db, session, b)
  const { action, local } = b
  if (action === 'report') {
    check(canReport(u), 'Sin permiso para ver reportes.', 403)
    return json(await sales(db, local, b.start, b.end))
  }
  if (['config', 'generate', 'links', 'rotate'].includes(action)) {
    check(canManage(u), 'No tenés permiso para editar la configuración del salón.', 403)
    if (action === 'generate') {
      check(Array.isArray(b.labels) && b.labels.length && b.labels.length <= 100)
      const rows = [...new Set(b.labels.map(label))].map((mesa) => ({ restaurant_id: local, mesa }))
      await read(
        db.from('salon_mesas').upsert(rows, { onConflict: 'restaurant_id,mesa', ignoreDuplicates: true }),
      )
    }
    if (action === 'rotate') {
      check(uuid(b.id))
      const { randomUUID } = await import('node:crypto')
      await read(
        db
          .from('salon_mesas')
          .update({ token: randomUUID() })
          .eq('restaurant_id', local)
          .eq('id', b.id)
          .select('id')
          .single(),
      )
    }
    if (action === 'links')
      await read(db.from('salon_redes').upsert({ restaurant_id: local, ...socials(b.links) }))
    const [tables, links] = await Promise.all([
      read(db.from('salon_mesas').select('id,mesa,token').eq('restaurant_id', local).order('mesa')),
      read(
        db.from('salon_redes').select('maps,instagram,facebook').eq('restaurant_id', local).maybeSingle(),
      ),
    ])
    return json({ tables, links: socials(links) })
  }
  const cashier =
    ['CAJERO', 'ADMIN', 'GERENTE', 'DESARROLLADOR'].includes(u.rol) && u.permisos?.cobro !== false
  const waiter =
    ['MESERO', 'MOZO', 'CAJERO', 'ADMIN', 'GERENTE', 'DESARROLLADOR'].includes(u.rol) &&
    u.permisos?.pedidos !== false
  if (action === 'invoice') {
    check(cashier, 'Sin permiso de caja.', 403)
    check(uuid(b.order))
    const row = await read(
      db
        .from('salon_avisos')
        .select('metodo,ruc,razon,mesa,orders!inner(estado,mesa,restaurant_id)')
        .eq('restaurant_id', local)
        .eq('pedido', b.order)
        .maybeSingle(),
    )
    if (
      !row ||
      row.orders.restaurant_id !== local ||
      row.orders.estado !== 'ENTREGADO' ||
      row.orders.mesa !== row.mesa
    )
      return json(null)
    return json({ metodo: row.metodo, ruc: row.ruc, razon: row.razon })
  }
  check(waiter, 'Sin permiso para ver avisos de salón.', 403)
  if (action === 'ack') {
    check(uuid(b.id))
    await read(
      db
        .from('salon_avisos')
        .update({ atendido: new Date().toISOString(), atendido_por: u.id })
        .eq('restaurant_id', local)
        .eq('id', b.id)
        .is('atendido', null),
    )
    return json({ ok: true })
  }
  check(action === 'alerts')
  if (!cache.has('clean:' + local) || cache.get('clean:' + local) < Date.now()) {
    await read(db.rpc('salon_limpiar', { p_local: local }))
    cache.set('clean:' + local, Date.now() + 60000)
  }
  const list = await read(
    db
      .from('salon_avisos')
      .select('id,mesa,tipo,creado,metodo,ruc,pedido,orders(estado,mesa,nombre_cuenta,restaurant_id)')
      .eq('restaurant_id', local)
      .is('atendido', null)
      .gte('creado', since(48))
      .order('creado'),
  )
  return json(
    list
      .filter((a) =>
        a.tipo === 'MOZO'
          ? Date.parse(a.creado) >= Date.now() - 7200000
          : a.orders?.estado === 'ENTREGADO' &&
            a.orders.restaurant_id === local &&
            a.orders.mesa === a.mesa,
      )
      .map(({ ruc, orders, ...a }) => ({
        ...a,
        factura: !!ruc,
        cuenta: orders?.nombre_cuenta,
        canCharge: cashier,
      })),
  )
}
// En la vista previa protegida se comprueba la conexión sin devolver registros.
export async function GET() {
  if (process.env.VERCEL_ENV !== 'preview') return json({ ok: false }, 405)
  try {
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const checks = await Promise.all([
      db.from('salon_sesiones').select('usuario,users!inner(id,restaurants!inner(activo))').limit(0),
      db.from('salon_mesas').select('mesa').limit(0),
      db.from('salon_redes').select('maps,instagram,facebook').limit(0),
      db.from('salon_avisos').select('pedido,orders(estado,mesa,restaurant_id)').limit(0),
      db.from('salon_visitas').select('pedido,orders!inner(id,order_items(cantidad))').limit(0),
      db.from('salon_envios').select('creado').limit(0),
      db.from('promociones').select('precio_final,promocion_items(menu_item_id)').limit(0),
    ])
    if (checks.some((r) => r.error)) return json({ ok: false }, 503)
    return json({ ok: true })
  } catch {
    return json({ ok: false }, 503)
  }
}
export async function POST(req) {
  try {
    check(req.headers.get('content-type')?.split(';')[0] === 'application/json')
    const origin = req.headers.get('origin')
    check(!origin || new URL(origin).host === req.headers.get('host'), 'Origen no permitido.', 403)
    const txt = await req.text()
    check(txt.length < 65000, 'La solicitud es demasiado grande.', 413)
    const b = JSON.parse(txt)
    check(b && typeof b.action === 'string')
    limit(req, b.action)
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
    check(secret, setup, 503)
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const session = req.cookies.get(cookie)?.value
    if (b.action === 'login') return await login(db, b)
    if (b.action === 'logout') {
      if (session) await read(db.from('salon_sesiones').delete().eq('huella', hash(session)))
      const res = json({ ok: true })
      res.cookies.set(cookie, '', { ...opts, maxAge: 0 })
      return res
    }
    check(uuid(b.local))
    if (['init', 'ranking', 'order', 'track', 'bill', 'call'].includes(b.action)) return await guest(db, b)
    return await team(db, b, session && hash(session))
  } catch (e) {
    if (e instanceof SalonError) return json({ error: e.message }, e.status)
    if (e instanceof SyntaxError) return json({ error: 'Solicitud inválida.' }, 400)
    console.error('salon', e.name)
    return json({ error: 'No pudimos conectar con el salón. Volvé a intentar.' }, 503)
  }
}
