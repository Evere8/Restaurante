import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID as uuid } from 'node:crypto'
const db = new PGlite()
const sql = readFileSync('supabase/migrations/20261231_equipo.sql', 'utf8').replace(
  'create extension if not exists pg_net with schema extensions;',
  '',
)
const [local, otro, link, pedido, externo] = [uuid(), uuid(), uuid(), uuid(), uuid()]
async function valor(q, args = []) {
  return Object.values((await db.query(q, args)).rows[0])[0]
}
try {
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema net;
 create table net.fila(body jsonb);
 create function net.http_post(url text,body jsonb,timeout_milliseconds int) returns void language sql as $$insert into net.fila values($2);$$;
 create table restaurants (id uuid primary key,activo boolean default true,en_mantenimiento boolean default false);
 create type estado as enum ('NUEVO','PREPARANDO','LISTO','ENTREGADO','PAGADO');
 create table orders(id uuid primary key,restaurant_id uuid,estado estado,created_at timestamptz default now(),tiempo_inicio_preparacion timestamptz,tiempo_listo timestamptz);
 grant select,insert,update on orders,restaurants to service_role;
 insert into restaurants(id) values('${local}'),('${otro}');`)
  await db.exec(sql)
  await db.exec(sql)
  for (const role of ['anon', 'authenticated']) {
    await db.exec('set role ' + role)
    await assert.rejects(valor("select public.equipo_plazo('test')"), /permission denied/)
    await assert.rejects(valor('select * from equipo_accesos'), /permission denied/)
  }
  await db.exec('set role service_role')
  const hora = (t, a = '07:30', b = '16:00') =>
    valor("select equipo_fin($1,$2,$3::timestamp at time zone 'America/Asuncion') is not null", [
      a,
      b,
      '2026-12-31 ' + t,
    ])
  for (const [t, ok] of [
    ['07:29:59', false],
    ['07:30', true],
    ['15:59:59', true],
    ['16:00', false],
  ])
    assert.equal(await hora(t), ok)
  assert.equal(await hora('16:00', '16:00', '21:00'), true)
  assert.equal(await hora('21:00', '16:00', '21:00'), false)
  assert.equal(await hora('01:00', '21:00', '02:00'), true)
  assert.equal(await hora('02:00', '21:00', '02:00'), false)
  const turno = (x, y) =>
    db.exec(
      `update equipo_accesos set desde=(now() at time zone 'America/Asuncion'+interval '${x} hours')::time,hasta=(now() at time zone 'America/Asuncion'+ interval '${y} hours')::time`,
    )
  await db.exec(`insert into equipo_accesos(id,restaurant_id,nombre,clave,desde,hasta) values('${link}','${local}','prueba','mock','07:30','16:00');
 insert into equipo_sesiones values('s','${link}',now()+interval '1 day','{}');`)
  for (let i = 0; i < 9; i++) assert.equal(await valor('select equipo_intento($1)', [link]), i < 8)
  const avanzar = (id, orig, dest) => valor("select equipo_avanzar('s',$1,$2,$3)", [id, orig, dest])
  await turno(-1, 1)
  assert.ok((await valor("select equipo_plazo('s')")) > 0)
  await db.exec(`insert into orders values('${pedido}','${local}','NUEVO'),('${externo}','${otro}','NUEVO')`)
  assert.equal(await valor('select count(*)::int from equipo_avisos'), 1)
  assert.equal(await avanzar(externo, 'NUEVO', 'LISTO'), false)
  assert.equal(await avanzar(pedido, 'NUEVO', 'PAGADO'), false)
  assert.equal(await avanzar(pedido, 'NUEVO', 'PREPARANDO'), true)
  assert.equal(await avanzar(pedido, 'NUEVO', 'LISTO'), false)
  await turno(1, 2)
  assert.equal(await valor("select equipo_plazo('s')"), null)
  assert.equal(await avanzar(pedido, 'PREPARANDO', 'LISTO'), false)
  await db.exec(`insert into orders values(gen_random_uuid(),'${local}','NUEVO')`)
  assert.equal(await valor('select count(*)::int from equipo_avisos'), 1)
  await turno(-1, 1)
  assert.equal(await avanzar(pedido, 'PREPARANDO', 'LISTO'), true)
  assert.equal(await avanzar(pedido, 'LISTO', 'ENTREGADO'), true)
  await db.exec('delete from equipo_accesos')
  assert.equal(await valor('select count(*)::int from equipo_sesiones'), 0)
  await db.exec('reset role')
  assert.equal(await valor('select count(*)::int from net.fila'), 1)
  console.log('OK turnos Paraguay, denegación, corte, avisos, control de estado y revocación')
} finally {
  await db.close()
}
