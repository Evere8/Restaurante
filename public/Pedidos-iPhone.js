// Pedidos · Equipo para Scriptable. Nunca copies una contraseña dentro del código.
const key = 'py.nisitec.pedidos.sesion.v1'
const base = 'https://www.agenciaviapy.com'
const run = 'scriptable:///run?scriptName=' + encodeURIComponent(Script.name())
const token = () => (Keychain.contains(key) ? Keychain.get(key) : '')
async function api(action, args = {}) {
  const req = new Request(base + '/api/equipo')
  req.method = 'POST'
  req.timeoutInterval = 10
  req.headers = {
    'Content-Type': 'application/json',
    ...(token() ? { Authorization: 'Bearer ' + token() } : {}),
  }
  req.body = JSON.stringify({ action, ...args })
  const data = await req.loadJSON()
  if (req.response.statusCode === 401 && Keychain.contains(key)) Keychain.remove(key)
  if (data.error) throw Error(data.error)
  return data
}
async function aviso(title, message) {
  const a = new Alert()
  a.title = title
  a.message = message
  a.addAction('Aceptar')
  await a.presentAlert()
}
async function ingresar() {
  const a = new Alert()
  a.title = 'Pedidos · Equipo'
  a.message = 'Pegá el enlace recibido del restaurante. Usá tu contraseña de empleado.'
  a.addTextField('Enlace de WhatsApp')
  a.addSecureTextField('Contraseña')
  a.addAction('Entrar')
  a.addCancelAction('Cancelar')
  if ((await a.presentAlert()) < 0) return false
  const res = await api('login', {
    invite: a.textFieldValue(0).trim().split('#').pop(),
    password: a.textFieldValue(1),
    native: true,
  })
  Keychain.set(key, res.token)
  return true
}
async function voz() {
  const text = await Dictation.start('es')
  if (!text) return
  const r = await api('voice', { text })
  await aviso('Pedidos', r.message)
}
const steps = ['NUEVO', 'PREPARANDO', 'LISTO', 'ENTREGADO']
const labels = ['Nuevo', 'En cocina', 'Listo']
const actions = ['Iniciar', 'Terminar', 'Entregado']
const safety = 180000
function blank() {
  const w = new ListWidget()
  w.backgroundColor = new Color('#14362d')
  w.setPadding(9, 11, 9, 11)
  w.refreshAfterDate = new Date(Date.now() + 120000)
  w.url = run
  return w
}
function label(parent, txt, size, color = '#ffffff', bold = false, lines = 1) {
  const el = parent.addText(txt)
  el.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size)
  el.textColor = new Color(color)
  el.minimumScaleFactor = 0.72
  el.lineLimit = lines
  return el
}
function control(parent, title, id) {
  if (typeof parent.addButton === 'function' && parseInt(Device.systemVersion(), 10) >= 17)
    parent.addButton(title, { id })
  else
    label(parent, title, 13, id.startsWith('paso:') ? '#8c3200' : '#ffce96', true).url =
      run + '&accion=' + encodeURIComponent(id)
}
function pages(orders) {
  const cards = []
  for (const o of orders.slice().reverse()) {
    const index = steps.indexOf(o.estado)
    if (index < 0 || index >= 3) continue
    const place = o.mesa
      ? /^mesa /i.test(o.mesa)
        ? o.mesa
        : 'Mesa ' + o.mesa
      : o.tipo === 'DELIVERY'
        ? 'Delivery'
        : o.tipo === 'PARA_LLEVAR'
          ? 'Para llevar'
          : 'Mostrador'
    const parts = [...o.items]
    if (o.notas) parts.push('Nota · ' + o.notas)
    const lines = []
    for (const part of parts) {
      let text = part.replace(/\s+/g, ' ').trim()
      while (text.length > 29) {
        let end = text.lastIndexOf(' ', 29)
        if (end < 10) end = 29
        lines.push(text.slice(0, end))
        text = text.slice(end).trim()
      }
      if (text) lines.push(text)
    }
    if (!lines.length) lines.push('Sin productos detallados')
    const n = Math.ceil(lines.length / 3)
    for (let i = 0; i < n; i++)
      cards.push({
        o,
        index,
        place,
        detail: lines.slice(3 * i, 3 * i + 3).join('\n'),
        part: n === 1 ? '' : ' · ' + (i + 1) + '/' + n,
        last: i === n - 1,
      })
  }
  return cards
}
async function main() {
  const home = config.runsInWidget
  const action = args.widgetAction?.id || args.queryParameters?.accion || ''
  let w = blank()
  try {
    if (!home && !token() && !(await ingresar())) return
    if (!token()) throw Error('Abrí el widget para ingresar.')
    if (!home && args.queryParameters.voz === '1') {
      await voz()
      return
    }
    let start = Date.now()
    let data = await api('list')
    let [type, pageIndex, id, from] = action.split(':')
    let notice = ''
    if (type === 'paso') {
      // En versiones sin controles interactivos, confirmar siempre al abrir una URL.
      if (!args.widgetAction?.id) {
        const ticket = data.orders.find((o) => o.id === id && o.estado === from)
        if (!ticket || !actions[steps.indexOf(from)]) throw Error('El pedido cambió. Revisá el tablero.')
        const confirm = new Alert()
        confirm.title =
          actions[steps.indexOf(from)] + ' · ' + (ticket.mesa ? 'Mesa ' + ticket.mesa : 'Mostrador')
        confirm.message = ticket.items.join(' · ')
        confirm.addAction('Confirmar')
        confirm.addCancelAction('Cancelar')
        if ((await confirm.presentAlert()) < 0) return
      }
      const idx = steps.indexOf(from)
      if (
        idx >= 0 &&
        idx < 3 &&
        data.orders.some((o) => o.id === id && o.estado === from) &&
        Date.now() < start + data.remaining
      ) {
        await api('advance', { id, from, to: steps[idx + 1] })
        start = Date.now()
        data = await api('list')
        notice = '✓ '
      } else notice = 'Cambió · '
    }
    const deadline = start + Number(data.remaining)
    if (!Number.isFinite(deadline) || deadline <= Date.now()) throw Error('Fuera de turno')
    const large = ['large', 'extraLarge'].includes(config.widgetFamily) || !home
    const per = large ? 2 : 1
    const list = pages(data.orders)
    const n = Math.max(1, Math.ceil(list.length / per))
    const page = Math.max(0, Math.min(n - 1, parseInt(pageIndex, 10) || 0))
    if (home && config.widgetFamily === 'small') {
      label(w, 'Pedidos', 16, '#ffce96', true)
      label(w, 'Elegí tamaño mediano o grande.', 13, '#ffffff', false, 3)
    } else if (deadline - Date.now() <= safety) {
      label(w, 'Fin de turno cercano', 15, '#ffce96', true)
      label(w, 'Usá el tablero hasta el cierre.', 13)
    } else {
      const top = w.addStack()
      top.centerAlignContent()
      label(
        top,
        notice + new Date().toTimeString().slice(0, 5) + '  ·  ' + (page + 1) + '/' + n,
        13,
        '#f7d6bc',
        true,
      )
      top.addSpacer()
      if (n > 1) {
        control(top, '‹', 'pag:' + ((page + n - 1) % n))
        control(top, '›', 'pag:' + ((page + 1) % n))
      }
      if (typeof top.addRefreshButton === 'function' && parseInt(Device.systemVersion(), 10) >= 17)
        top.addRefreshButton('↻')
      top.addSpacer(7)
      label(top, '🎙 Hablar', 14, '#ffd39e', true).url = run + '&voz=1'
      if (!list.length) {
        w.addSpacer(10)
        label(w, 'Sin pedidos activos', 15)
      }
      for (const card of list.slice(page * per, (page + 1) * per)) {
        const { o, index, place, part, detail, last } = card
        w.addSpacer(5)
        const box = w.addStack()
        box.layoutVertically()
        box.backgroundColor = new Color('#fff8ed')
        box.cornerRadius = 12
        box.setPadding(5, 9, 6, 9)
        const row = box.addStack()
        row.centerAlignContent()
        label(row, place + ' · ' + labels[index] + part, 14, '#123e30', true)
        row.addSpacer()
        if (last) control(row, actions[index], 'paso:' + page + ':' + o.id + ':' + o.estado)
        else label(row, 'Continúa ›', 11, '#a34720', true)
        label(box, detail, 13, '#24332e', false, 3)
      }
      w.addSpacer()
      w.refreshAfterDate = new Date(Math.min(deadline - safety, Date.now() + 60000))
    }
    if (!home) {
      const a = new Alert()
      a.title = 'Pedidos · ' + data.shift
      a.message = notice + 'Actualizado. Elegí una opción.'
      a.addAction('Hablar')
      a.addAction('Ver tablero')
      a.addAction('Vista del widget')
      a.addDestructiveAction('Cerrar sesión')
      a.addCancelAction('Volver')
      const option = await a.presentSheet()
      if (option === 0) await voz()
      if (option === 1) Safari.open(base + '/equipo')
      if (option === 2) await w.presentLarge()
      if (option === 3) {
        await api('logout')
        if (Keychain.contains(key)) Keychain.remove(key)
      }
    }
  } catch (e) {
    w = blank()
    if (home) {
      label(w, 'Pedidos', 18, '#f7d6bc', true)
      w.addSpacer(6)
      label(w, token() ? 'Acceso cerrado o sin conexión' : 'Tocá para ingresar', 14)
    } else await aviso('Pedidos', e.message || 'No se pudo conectar')
  }
  if (home) Script.setWidget(w)
}
await main()
Script.complete()
