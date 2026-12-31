import { check } from './salon.mjs'
import { normalize, numeros } from './voz.mjs'
export const pasos = ['NUEVO', 'PREPARANDO', 'LISTO', 'ENTREGADO']
export const etiquetas = {
  NUEVO: 'Nuevo',
  PREPARANDO: 'En preparación',
  LISTO: 'Listo',
  ENTREGADO: 'Entregado',
}
export const siguiente = { NUEVO: 'Empezar', PREPARANDO: 'Marcar listo', LISTO: 'Entregar' }
export function transicion(estado, destino, ahora) {
  const a = pasos.indexOf(estado),
    b = pasos.indexOf(destino)
  check(a >= 0 && b > a, 'Ese pedido ya pasó de estado. Revisá el tablero.', 409)
  const patch = { estado: destino }
  if (a === 0) patch.tiempo_inicio_preparacion = ahora
  if (a < 2 && b >= 2) patch.tiempo_listo = ahora
  return patch
}
const limpio = (x) =>
  normalize(x)
    .replace(/[^a-z0-9 ]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
export function interpretar(frase, pedidos) {
  const ayuda = 'Decí, por ejemplo, “Ya terminé el pedido de José de la mesa dos”.'
  const t = numeros(limpio(frase))
  check(
    !/[?¿]/.test(frase) &&
      !/\b(no|nunca|sin|faltan?|todavia|pendiente|anula|cancela|cobrar|pagar|cuando|si|o|y|como|cual|estara|quiero|voy|por entregar|por terminar|falta)\b/.test(
        t,
      ),
    ayuda,
  )
  const acciones = [
    [
      'PREPARANDO',
      /\b(preparando|empece|empezamos|inicie|iniciamos|comence|a preparar|en preparacion|en cocina|empezar|iniciar)\b/,
    ],
    ['LISTO', /\b(list[oa]|termine|terminamos|terminad[oa]|finalice|finalizado|preparad[oa]|acabe)\b/],
    ['ENTREGADO', /\b(entregue|entregamos|entregad[oa]|entregar|servi|servido)\b/],
  ].filter(([, r]) => r.test(t))
  check(acciones.length === 1, ayuda)
  const [destino, patron] = acciones[0]
  const mesa = t.match(/\bmesa (?:numero )?(\d+)\b/)?.[1]
  check(!t.includes('mesa') || mesa, ayuda)
  const resto = t
    .replace(patron, ' ')
    .replace(/\bmesa (?:numero )?\d+\b/, ' ')
    .replace(
      /\b(yo|ya|el|la|al|lo|del|de|por|favor|esta|quedo|pedido|orden|para|cliente|a|marcar|marca|como|en|poner|pon|nombre|se|ha|con|su)\b/g,
      ' ',
    )
    .trim()
  const nombre = resto.split(/\s+/).filter(Boolean)
  check((mesa || nombre.length) && nombre.every((x) => /^[a-z]+$/.test(x)), ayuda)
  const matches = pedidos.filter((p) => {
    const tokens = limpio(p.nombre).split(' ')
    return (!mesa || limpio(p.mesa).replace(/^mesa /, '') === mesa) && nombre.every((x) => tokens.includes(x))
  })
  check(matches.length, 'No encontré ese pedido. Revisá la mesa y el nombre.', 404)
  if (matches.length === 1) transicion(matches[0].estado, destino, '')
  return { destino, matches }
}
