'use client'
import { useState, useEffect } from 'react'
import { salon } from '@/lib/salon.mjs'
import { toast } from 'sonner'
import { Copy, Link2, MessageCircle, Trash2 } from 'lucide-react'

function Horario({ desde, hasta, cambiar }) {
  const cls = 'rounded-lg px-2 py-2 border text-sm w-full mt-1 bg-white'
  return (
    <fieldset className="w-full grid gap-2 grid-cols-2 sm:grid-cols-4 col-span-full items-end text-sm">
      <legend className="font-medium mb-1">Turno diario · Hora de Paraguay</legend>
      <button type="button" className={cls} onClick={() => cambiar(['07:30', '16:00'])}>
        Mañana · 07:30–16:00
      </button>
      <button type="button" className={cls} onClick={() => cambiar(['16:00', '21:00'])}>
        Tarde · 16:00–21:00
      </button>
      <label>
        Entrada
        <input
          type="time"
          required
          className={cls}
          value={desde}
          onChange={(e) => cambiar([e.target.value, hasta])}
        />
      </label>
      <label>
        Salida
        <input
          type="time"
          required
          className={cls}
          value={hasta}
          onChange={(e) => cambiar([desde, e.target.value])}
        />
      </label>
      <p className="col-span-full text-xs text-slate-600">
        {desde > hasta ? 'La salida es al día siguiente. ' : ''}A la hora de salida se bloquean los pedidos y
        los avisos.
      </p>
    </fieldset>
  )
}
export default function AccesoPersonal({ local }) {
  const [horario, H] = useState(['07:30', '16:00']),
    [editar, U] = useState(null),
    [turno, T] = useState([])
  const [name, n] = useState(''),
    [password, p] = useState(''),
    [list, set] = useState([]),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  async function sync(action = 'teamList', id) {
    wait(true)
    fail('')
    try {
      const r = await salon(action, {
        local,
        ...(action === 'teamCreate'
          ? { name, password, desde: horario[0], hasta: horario[1] }
          : { id, desde: turno[0], hasta: turno[1] }),
      })
      set(r.list)
      if (action === 'teamShift') {
        U(null)
        toast.success('Horario actualizado.')
      }
      if (action === 'teamCreate') {
        p('')
        n('')
        toast.success('Acceso creado. Enviá la contraseña por separado.')
      }
      if (action === 'teamDelete') toast.success('Se cerraron las sesiones de este enlace.')
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    sync()
  }, [local])
  const btn =
    'rounded-lg px-3 py-2 flex items-center justify-center gap-2 text-sm font-medium border disabled:opacity-50'
  return (
    <section className="bg-white rounded-xl border p-5 mb-5 text-slate-900">
      <h2 className="text-xl font-semibold flex gap-2 items-center">
        <Link2 size={20} />
        Accesos a Pedidos
      </h2>
      <p className="my-2 text-sm text-slate-600">
        Creá un enlace por persona para cocina o salón. Podrá ver pedidos y cambiar su estado, también por
        voz. Compartí la contraseña por separado.
      </p>
      <form
        className="grid sm:grid-cols-3 gap-2 my-4 items-end"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) sync('teamCreate')
        }}
      >
        <label className="text-sm">
          Nombre del empleado
          <input
            required
            className="block border rounded-lg px-3 py-2 w-full text-base mt-1"
            value={name}
            minLength={2}
            maxLength={54}
            onChange={(e) => n(e.target.value)}
            placeholder="Ana · Cocina"
          />
        </label>
        <label className="text-sm">
          Contraseña del empleado
          <input
            required
            type="password"
            minLength="8"
            maxLength="128"
            autoComplete="new-password"
            className="block border rounded-lg px-3 py-2 w-full text-base mt-1"
            value={password}
            onChange={(e) => p(e.target.value)}
            placeholder="Mínimo 8 caracteres"
          />
        </label>
        <Horario desde={horario[0]} hasta={horario[1]} cambiar={H} />
        <button disabled={busy} className={btn + ' bg-orange-700 text-white h-11'}>
          Crear enlace
        </button>
      </form>
      {error && (
        <p role="alert" className="text-red-700 text-sm">
          {error}
        </p>
      )}
      {list.map((a) => {
        const url = location.origin + '/equipo#' + a.id
        return (
          <div key={a.id} className="border-t flex flex-wrap gap-2 items-center pt-3 mt-3">
            <strong className="mr-auto break-all text-sm">
              {a.nombre}
              <span className="block text-xs font-normal text-slate-500">
                {a.desde.slice(0, 5)} – {a.hasta.slice(0, 5)} · Paraguay
              </span>
            </strong>
            <button
              type="button"
              className={btn}
              onClick={() => {
                U(editar === a.id ? null : a.id)
                T([a.desde.slice(0, 5), a.hasta.slice(0, 5)])
              }}
            >
              Horario
            </button>
            <button
              type="button"
              className={btn}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url)
                  toast.success('Enlace copiado')
                } catch {
                  prompt('Copiá este enlace', url)
                }
              }}
            >
              <Copy size={15} />
              Copiar
            </button>
            <a
              target="_blank"
              rel="noopener noreferrer"
              className={btn + ' text-emerald-800 bg-emerald-50'}
              href={
                'https://wa.me/?text=' +
                encodeURIComponent(
                  'Tu acceso a Pedidos. Abrilo en Chrome o Safari e ingresá la contraseña que te paso por separado.\n' +
                    url,
                )
              }
            >
              <MessageCircle size={16} />
              WhatsApp
            </a>
            <button
              type="button"
              disabled={busy}
              className={btn + ' text-red-700'}
              onClick={() =>
                confirm('¿Quitar el acceso de ' + a.nombre + ' y cerrar todas sus sesiones?') &&
                sync('teamDelete', a.id)
              }
            >
              <Trash2 size={15} />
              Revocar
            </button>
            {editar === a.id && (
              <form
                className="w-full bg-slate-50 p-3 rounded-xl"
                onSubmit={(e) => {
                  e.preventDefault()
                  sync('teamShift', a.id)
                }}
              >
                <Horario desde={turno[0]} hasta={turno[1]} cambiar={T} />
                <button disabled={busy} className={btn + ' bg-emerald-900 text-white mt-3'}>
                  Guardar horario
                </button>
              </form>
            )}
          </div>
        )
      })}
    </section>
  )
}
