import { hear, maxVoiceBody } from '@/lib/asistenteServer.mjs'
import { NextResponse } from 'next/server'
import { createHash, randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import push from 'web-push'
import { SalonError, check, trim, uuid } from '@/lib/salon.mjs'
import { coincide, destinoPush } from '@/lib/equipoServer.mjs'
import { pasos, transicion, interpretar, etiquetas } from '@/lib/vozEquipo.mjs'

export const dynamic = 'force-dynamic'
const cookie = 'crm_equipo'
const age = 30 * 86400
const opts = {
  sameSite: 'strict',
  httpOnly: true,
  path: '/api/equipo',
  secure: process.env.NODE_ENV === 'production' && process.env.SALON_LOCAL !== '1',
}
const json = (data, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
const digest = (s) => createHash('sha256').update(s).digest('hex')
const now = (ms = 0) => new Date(Date.now() + ms).toISOString()
const cerrado = 'Fuera de turno. El acceso se habilita únicamente durante tu horario de trabajo en Paraguay.'
async function plazo(db, h) {
  const ms = await read(db.rpc('equipo_plazo', { firma: h }))
  check(ms > 0, cerrado, 403)
  return ms
}
const expired = 'Ingresá con tu enlace y contraseña.'
async function read(query) {
  const { data, error } = await query
  if (error) {
    console.error('equipo', error.code)
    throw new SalonError('No se pudo conectar con Pedidos. Volvé a intentar.', 503)
  }
  return data
}
async function llaves(db) {
  const buscar = () => read(db.from('equipo_push').select('publica,privada').eq('id', 1).maybeSingle())
  let keys = await buscar()
  if (!keys) {
    const k = push.generateVAPIDKeys()
    await read(
      db
        .from('equipo_push')
        .upsert({ id: 1, publica: k.publicKey, privada: k.privateKey }, { ignoreDuplicates: true }),
    )
    keys = await buscar()
  }
  return keys
}
async function avisar(db, b) {
  check(uuid(b.event))
  const fila = await read(
    db
      .from('equipo_avisos')
      .delete()
      .eq('evento', b.event)
      .gt('creado', now(-900000))
      .select('restaurant_id')
      .maybeSingle(),
  )
  check(fila, 'Aviso vencido.', 404)
  const sesiones = await read(
    db
      .from('equipo_sesiones')
      .select(
        'huella,suscripcion,equipo_accesos!inner(restaurant_id,restaurants!inner(activo,en_mantenimiento))',
      )
      .eq('equipo_accesos.restaurant_id', fila.restaurant_id)
      .eq('equipo_accesos.restaurants.activo', true)
      .eq('equipo_accesos.restaurants.en_mantenimiento', false)
      .gt('vence', now())
      .not('suscripcion', 'is', null),
  )
  const keys = await llaves(db)
  await Promise.allSettled(
    sesiones.map(async (s) => {
      if (!destinoPush(s.suscripcion)) return
      const ms = await read(db.rpc('equipo_plazo', { firma: s.huella }))
      if (!(ms > 1000)) return
      try {
        await push.sendNotification(s.suscripcion, JSON.stringify({ id: b.event }), {
          TTL: Math.min(180, Math.floor(ms / 1000)),
          urgency: 'high',
          timeout: 5500,
          vapidDetails: {
            subject: 'https://www.agenciaviapy.com/equipo',
            publicKey: keys.publica,
            privateKey: keys.privada,
          },
        })
      } catch (e) {
        if ([404, 410].includes(e.statusCode))
          await read(
            db
              .from('equipo_sesiones')
              .update({ suscripcion: null })
              .eq('huella', s.huella)
              .eq('suscripcion->>endpoint', s.suscripcion.endpoint),
          )
        else console.error('equipo push', e.statusCode)
      }
    }),
  )
  return json({ ok: true })
}
async function ingresar(db, b, old) {
  const msg = 'Enlace o contraseña incorrectos. Si ya lo intentaste varias veces, esperá 10 minutos.'
  check(
    uuid(b.invite) && typeof b.password === 'string' && b.password.length >= 8 && b.password.length <= 128,
    msg,
    401,
  )
  check(await read(db.rpc('equipo_intento', { enlace: b.invite })), msg, 401)
  const row = await read(
    db
      .from('equipo_accesos')
      .select('id,clave,desde,hasta,restaurants!inner(activo,en_mantenimiento)')
      .eq('id', b.invite)
      .maybeSingle(),
  )
  check(
    row?.restaurants?.activo && !row.restaurants.en_mantenimiento && (await coincide(b.password, row.clave)),
    msg,
    401,
  )
  check(
    await read(db.rpc('equipo_fin', { desde: row.desde, hasta: row.hasta, instante: now() })),
    cerrado,
    403,
  )
  const token = randomBytes(32).toString('hex')
  await read(db.from('equipo_accesos').update({ intentos: 0, inicio: now() }).eq('id', row.id))
  await read(db.from('equipo_sesiones').delete().eq('acceso', row.id).lt('vence', now()))
  await read(
    db.from('equipo_sesiones').insert({ huella: digest(token), acceso: row.id, vence: now(age * 1000) }),
  )
  if (b.native === true) return json({ token })
  if (old) await read(db.from('equipo_sesiones').delete().eq('huella', old))
  const res = json({ ok: true })
  res.cookies.set(cookie, token, { ...opts, maxAge: age })
  return res
}
async function listar(db, local) {
  const rows = await read(
    db
      .from('orders')
      .select(
        'id,estado,mesa,tipo,customer_nombre,nombre_cuenta,created_at,tiempo_inicio_preparacion,tiempo_listo,nota_cliente,nota_cocina,customers(nombre,restaurant_id),order_items(cantidad,nombre_item_snapshot)',
      )
      .eq('restaurant_id', local)
      .gte('created_at', now(-2 * 86400000))
      .in('estado', pasos)
      .order('created_at', { ascending: false }),
  )
  return rows.map((r) => ({
    id: r.id,
    estado: r.estado,
    mesa: r.mesa || '',
    tipo: r.tipo,
    creado: r.created_at,
    inicio: r.tiempo_inicio_preparacion,
    listo: r.tiempo_listo,
    nombre:
      (r.customers?.restaurant_id === local && r.customers.nombre) ||
      r.customer_nombre ||
      r.nombre_cuenta ||
      '',
    notas: [r.nota_cliente, r.nota_cocina].filter(Boolean).join(' · '),
    items: (r.order_items || []).map((i) => i.cantidad + ' × ' + i.nombre_item_snapshot),
  }))
}
async function cambiar(db, h, p, destino) {
  transicion(p.estado, destino, now())
  const row = await read(db.rpc('equipo_avanzar', { firma: h, pedido: p.id, anterior: p.estado, destino }))
  check(row, 'Otro compañero ya actualizó el pedido. Revisá el tablero.', 409)
  return json({
    message: [p.nombre, p.mesa && 'Mesa ' + p.mesa, etiquetas[destino]].filter(Boolean).join(' · '),
  })
}
export async function POST(req) {
  try {
    check(req.headers.get('content-type')?.split(';')[0] === 'application/json')
    const origin = req.headers.get('origin')
    check(!origin || new URL(origin).host === req.headers.get('host'), 'Origen no permitido.', 403)
    const txt = await req.text()
    check(txt.length < maxVoiceBody)
    const b = JSON.parse(txt)
    check(b?.action === 'listen' || txt.length < 8192)
    check(b && typeof b.action === 'string')
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const token =
      req.headers.get('authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1] ||
      req.cookies.get(cookie)?.value
    const h = token && digest(token)
    if (b.action === 'push') return await avisar(db, b)
    if (b.action === 'login') return await ingresar(db, b, h)
    if (b.action === 'logout') {
      if (h) await read(db.from('equipo_sesiones').delete().eq('huella', h))
      const res = json({ ok: true })
      res.cookies.set(cookie, '', { ...opts, maxAge: 0 })
      return res
    }
    check(h, expired, 401)
    const row = await read(
      db
        .from('equipo_sesiones')
        .select(
          'acceso,suscripcion,equipo_accesos!inner(restaurant_id,nombre,desde,hasta,restaurants!inner(nombre,activo,en_mantenimiento))',
        )
        .eq('huella', h)
        .gt('vence', now())
        .maybeSingle(),
    )
    const user = row?.equipo_accesos,
      rest = user?.restaurants
    check(rest?.activo && !rest.en_mantenimiento, expired, 401)
    const local = user.restaurant_id
    await plazo(db, h)
    if (b.action === 'listen') {
      const answer = await hear(req, b, row.acceso)
      await plazo(db, h)
      return json(answer)
    }
    if (b.action === 'key') return json({ key: (await llaves(db)).publica })
    if (b.action === 'subscribe') {
      const s = b.subscription
      check(s === null || destinoPush(s), 'Este servicio de notificaciones no es compatible.')
      if (s)
        await read(
          db.from('equipo_sesiones').update({ suscripcion: null }).eq('suscripcion->>endpoint', s.endpoint),
        )
      await read(
        db
          .from('equipo_sesiones')
          .update({
            suscripcion: s
              ? { endpoint: s.endpoint, keys: { auth: s.keys.auth, p256dh: s.keys.p256dh } }
              : null,
          })
          .eq('huella', h),
      )
      return json({ ok: true })
    }
    check(['list', 'advance', 'voice'].includes(b.action), 'Acción no permitida.', 403)
    const orders = await listar(db, local)
    const remaining = await plazo(db, h)
    if (b.action === 'list')
      return json({
        orders,
        remaining,
        shift: user.desde.slice(0, 5) + ' – ' + user.hasta.slice(0, 5),
        who: user.nombre,
        shop: rest.nombre,
        invite: row.acceso,
        notifications: !!row.suscripcion,
      })
    if (b.action === 'voice') {
      const { matches, destino } = interpretar(trim(b.text, 180), orders)
      if (matches.length !== 1)
        return json({
          choices: matches.filter((p) => pasos.indexOf(p.estado) < pasos.indexOf(destino)),
          destino,
          message: 'Hay varias coincidencias. Elegí el pedido en el tablero.',
        })
      return await cambiar(db, h, matches[0], destino)
    }
    const order = orders.find((x) => x.id === b.id)
    check(order && order.estado === b.from, 'El pedido cambió. Revisá el tablero.', 409)
    return await cambiar(db, h, order, b.to)
  } catch (e) {
    if (e instanceof SalonError) return json({ error: e.message }, e.status)
    if (e instanceof SyntaxError) return json({ error: 'Revisá los datos.' }, 400)
    console.error('equipo', e.name)
    return json({ error: 'No se pudo conectar. Volvé a intentar.' }, 503)
  }
}
