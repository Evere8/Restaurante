// Ensayo aislado. No necesita credenciales ni registros de producción.
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID as uuid } from 'node:crypto'
const db = new PGlite()
const sql = readFileSync('supabase/migrations/20261231_pedido_voz.sql', 'utf8')
const [local, user, product, key] = [uuid(), uuid(), uuid(), uuid()]
const run = async (q, args = []) => (await db.query(q, args)).rows
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create table orders (id uuid primary key,restaurant_id uuid not null, customer_nombre text,tipo text,mesa text,estado text,subtotal numeric,total numeric,tiempo_inicio_preparacion timestamptz,metodo_pago text,fecha_pago timestamptz,nota_cocina text);
create table menu_items (id uuid primary key,restaurant_id uuid,disponible boolean,precio_base numeric);
create table order_items (order_id uuid references orders,menu_item_id uuid references menu_items,nombre_item_snapshot text,precio_unitario numeric,cantidad int,total_item numeric);
grant insert,select on orders,order_items to service_role;
grant select on menu_items to service_role;
insert into menu_items values('${product}','${local}',true,12000);`)
  await db.exec(sql)
  await db.exec(sql)
  const payload = {
    tipo: 'SALA',
    mesa: '7',
    estado: 'PREPARANDO',
    nombre: 'Cliente de prueba',
    metodo: 'EFECTIVO',
    items: [{ id: product, nombre: 'Café', cantidad: 2, precio: 12000 }],
    total: 24000,
  }
  const order = (k = key, p = payload, f = 'a', r = local) =>
    run('select public.confirmar_pedido_voz($1,$2,$3,$4,$5) as id', [k, r, user, f, p])
  for (const role of ['anon', 'authenticated']) {
    await db.exec('set role ' + role)
    await assert.rejects(order(), /permission denied/)
    await assert.rejects(run('select * from voz_confirmaciones'), /permission denied/)
  }
  await db.exec('set role service_role')
  const first = await order()
  assert.deepEqual(await order(), first)
  await assert.rejects(order(key, payload, 'b'), /VOZ_DUPLICADO/)
  await assert.rejects(order(uuid(), payload, 'a', uuid()), /PEDIDO_INVALIDO/)
  await assert.rejects(order(uuid(), { ...payload, total: 1 }), /PEDIDO_INVALIDO/)
  await assert.rejects(order(uuid(), { ...payload, estado: 'PAGADO' }), /PEDIDO_INVALIDO/)
  await assert.rejects(
    order(uuid(), { ...payload, items: [...payload.items, { ...payload.items[0], id: uuid() }] }),
    /PEDIDO_INVALIDO/,
  )
  for (const t of ['orders', 'order_items', 'voz_confirmaciones'])
    assert.equal((await run('select count(*) n from ' + t))[0].n, 1)
  const [row] = await run('select * from orders')
  assert.equal(row.metodo_pago, 'EFECTIVO')
  assert.ok(row.fecha_pago && row.tiempo_inicio_preparacion)
  assert.equal(row.estado, 'PREPARANDO')
  await order(uuid(), { ...payload, estado: 'NUEVO', metodo: null })
  const [unpaid] = await run("select * from orders where estado='NUEVO'")
  assert.ok(!unpaid.fecha_pago && !unpaid.metodo_pago && !unpaid.tiempo_inicio_preparacion)
  console.log('OK · Confirmaciones, reintentos, permisos, comercios separados y escritura atómica')
} finally {
  await db.close()
}
