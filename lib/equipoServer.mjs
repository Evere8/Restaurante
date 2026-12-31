import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { check, trim, uuid } from './salon.mjs'
const derive = promisify(scrypt)
export async function contrasena(password, salt = randomBytes(16).toString('hex')) {
  check(
    typeof password === 'string' && password.trim().length >= 8 && password.length <= 128,
    'Usá una contraseña de 8 a 128 caracteres.',
  )
  return salt + '.' + (await derive(password, salt, 64)).toString('hex')
}
export async function coincide(password, clave) {
  const prueba = await contrasena(password, clave.split('.')[0])
  return prueba.length === clave.length && timingSafeEqual(Buffer.from(prueba), Buffer.from(clave))
}
export async function administrar(db, b, user, read) {
  check(
    ['ADMIN', 'DESARROLLADOR'].includes(user.rol) && user.permisos?.configuracion !== false,
    'Solo administración puede gestionar al equipo.',
    403,
  )
  const local = user.restaurant_id
  if (['teamCreate', 'teamShift'].includes(b.action)) {
    const valid = (x) => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x)
    check(
      valid(b.desde) && valid(b.hasta) && b.desde !== b.hasta,
      'Elegí una hora de entrada y otra de salida diferentes.',
    )
  }
  if (b.action === 'teamCreate') {
    const nombre = trim(b.name, 54)
    check(nombre.length >= 2, 'Ingresá un nombre para el acceso.')
    await read(
      db
        .from('equipo_accesos')
        .insert({
          nombre,
          desde: b.desde,
          hasta: b.hasta,
          restaurant_id: local,
          clave: await contrasena(b.password),
        }),
    )
  } else if (b.action === 'teamShift') {
    check(uuid(b.id))
    await read(
      db
        .from('equipo_accesos')
        .update({ desde: b.desde, hasta: b.hasta })
        .eq('restaurant_id', local)
        .eq('id', b.id),
    )
  } else if (b.action === 'teamDelete') {
    check(uuid(b.id))
    await read(db.from('equipo_accesos').delete().eq('restaurant_id', local).eq('id', b.id))
  }
  return {
    list: await read(
      db
        .from('equipo_accesos')
        .select('id,nombre,creado,desde,hasta')
        .eq('restaurant_id', local)
        .order('creado', { ascending: false }),
    ),
  }
}
export function destinoPush(sub) {
  try {
    const url = new URL(sub.endpoint)
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      sub.endpoint.length < 1500 &&
      /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/.test(
        url.hostname,
      ) &&
      /^[a-zA-Z0-9_-]{87}={0,2}$/.test(sub.keys.p256dh) &&
      /^[a-zA-Z0-9_-]{22}={0,2}$/.test(sub.keys.auth)
    )
  } catch {
    return false
  }
}
