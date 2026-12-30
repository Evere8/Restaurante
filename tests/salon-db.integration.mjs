// Test optativo. Ejecutar en la raíz con @electric-sql/pglite instalado para desarrollo.
// No se conecta a Supabase ni lee variables del entorno.
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID as id } from 'node:crypto'
const db = new PGlite()
const migration = readFileSync('supabase/migrations/20261230_salon.sql', 'utf8')
const [rest, other, token, product] = [id(), id(), id(), id()]
const q = async (sql, values = []) => (await db.query(sql, values)).rows
const count = async (table) => (await q('select count(*) n from ' + table))[0].n
try {
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table restaurants (id uuid primary key);
 create table users (id uuid primary key);
 create table orders (id uuid primary key default gen_random_uuid(),restaurant_id uuid,mesa text,estado text,origen text,tipo text,
   nota_cliente text,nombre_cuenta text,grupo_mesa_id uuid,subtotal numeric,total numeric,metodo_pago text,
   tiempo_inicio_preparacion timestamptz,tiempo_listo timestamptz);
 create table order_items (order_id uuid references orders,menu_item_id uuid,nombre_item_snapshot varchar(255),
  precio_unitario numeric,cantidad integer,total_item numeric);
 grant select, insert,update on orders,order_items to service_role;
 insert into restaurants(id) values('${rest}'),('${other}');`)
  await db.exec(migration)
  await db.exec(migration)
  await db.exec('set role anon')
  await assert.rejects(() => q('select * from salon_avisos'), /permission denied/)
  await assert.rejects(() => q('select salon_limpiar($1)', [rest]), /permission denied/)
  await db.exec('set role service_role')
  await q("insert into salon_mesas(restaurant_id,mesa,token) values ($1,'7',$2)", [rest, token])
  const call = (type = 'MOZO', r = rest, order = null, secret = 'phone') =>
    q('select salon_avisar($1,$2,$3,$4,$5,$6,$7,$8) state', [
      r,
      token,
      order,
      secret,
      type,
      type === 'MOZO' ? null : 'QR',
      null,
      null,
    ])
  await assert.rejects(() => call('MOZO', other), /QR_INVALIDO/)
  await call()
  await call()
  assert.equal(await count('salon_avisos'), 1)
  await q('update salon_avisos set atendido=now()')
  assert.equal((await call())[0].state, 'ATENDIDO')
  const orderLine = { id: product, cantidad: 2, nombre: 'Mandioca', precio: 5000 }
  const accounts = [
    { nombre: 'A', items: [orderLine] },
    { nombre: 'B', items: [orderLine] },
  ]
  const order = (key, rows, add = null, secret = 'phone') =>
    q("select salon_pedir($1,$2,$3,'7','SALA','Prueba',$4,$5,$6)", [
      rest,
      secret,
      key,
      JSON.stringify(rows),
      add,
      token,
    ])
  const key = id()
  await order(key, accounts)
  await order(key, accounts)
  assert.equal(await count('orders'), 2)
  assert.equal(await count('order_items'), 2)
  await assert.rejects(() => order(id(), accounts), /CUENTA_ACTIVA/)
  const [a, b] = await q('select * from orders order by nombre_cuenta')
  assert.ok(a.grupo_mesa_id && a.grupo_mesa_id === b.grupo_mesa_id)
  assert.equal(a.estado, 'NUEVO')
  await assert.rejects(() => call('CUENTA', rest, a.id), /NO_ENTREGADO/)
  await q("update orders set estado='ENTREGADO'")
  await assert.rejects(() => call('CUENTA', rest, a.id, 'different'), /PEDIDO_INVALIDO/)
  await call('CUENTA', rest, a.id)
  await call('CUENTA', rest, a.id)
  assert.equal(await count('salon_avisos'), 2)
  assert.equal((await q('select estado from orders where id=$1', [a.id]))[0].estado, 'ENTREGADO')
  await assert.rejects(() => order(id(), accounts.slice(0, 1), a.id), /CUENTA_CERRADA/)
  await order(id(), accounts.slice(0, 1), b.id)
  const extended = (await q('select * from orders where id=$1', [b.id]))[0]
  assert.equal(extended.estado, 'NUEVO')
  assert.equal(+extended.total, 20000)
  await q("update orders set estado='PAGADO' where id=$1", [a.id])
  await q('select salon_limpiar($1)', [rest])
  assert.equal(await count('salon_avisos'), 1)
  await assert.rejects(() =>
    order(id(), [accounts[0], { items: [{ ...orderLine, id: 'invalid' }] }], null, 'third'),
  )
  assert.equal(await count('orders'), 2)
  console.log(
    'OK · permisos, locales, entrega, reintento, cuentas separadas, ampliación, cobro y reversión transaccional',
  )
} finally {
  await db.close()
}
