import test from 'node:test'
import assert from 'node:assert/strict'
import { paidHistoryStart, fetchPaidHistory } from '../lib/paidHistory.mjs'

const now = new Date('2026-12-30T00:43:00Z') // aún 29/12 en Paraguay

test('dos meses calendario en hora paraguaya, no UTC ni fecha de creación', () => {
  assert.equal(paidHistoryStart(now), '2026-10-29T03:00:00.000Z')
  assert.equal(paidHistoryStart(new Date('2027-01-01T02:59:59Z')), '2026-10-31T03:00:00.000Z')
  assert.equal(paidHistoryStart(new Date('2027-01-01T03:00:00Z')), '2026-11-01T03:00:00.000Z')
  assert.equal(paidHistoryStart(new Date('2027-04-30T12:00:00Z')), '2027-02-28T03:00:00.000Z')
  assert.equal(paidHistoryStart(new Date('2028-04-30T12:00:00Z')), '2028-02-29T03:00:00.000Z')
})
function fakeClient(rows, maximum = 1000, failAt = -1) {
  const calls=[]
  return { calls, from(table) {
    assert.equal(table,'orders'); const state={table}; calls.push(state)
    return { select(columns) { assert.match(columns,/order_items\(\*\)/); return this },
      eq(k,v) { state[k]=v; return this },
      or(filter) { const m=filter.match(/^fecha_pago\.gte\.([^,]+),and\(fecha_pago\.is\.null,created_at\.gte\.([^)]*)\)$/); assert.ok(m); assert.equal(m[1],m[2]);state.start=m[1];return this },
      order(k,v) { (state.order??=[]).push([k,v]);return this },
      async range(start,end) {
        state.range=[start,end]; if(start===failAt)return {error:new Error('red')}
        const filtered=rows.filter(r=>r.restaurant_id===state.restaurant_id&&r.estado===state.estado&&(r.fecha_pago||r.created_at)>=state.start).sort((a,b)=>(b.fecha_pago||'').localeCompare(a.fecha_pago||'')||b.id.localeCompare(a.id))
        return {data:filtered.slice(start,Math.min(end+1,start+maximum)),error:null}
      }
    }
  }}
}
const row=(id,fecha_pago,created_at=fecha_pago,extra={})=>({id,fecha_pago,created_at,restaurant_id:'r1',estado:'PAGADO',...extra})

test('incluye fecha de cobro antigua, un pedido creado antes pero cobrado después, legado y bordes; excluye otra cuenta y otros estados',async()=>{
  const rows=[row('a','2026-11-01T12:00:00Z','2026-09-03T00:00:00Z'),row('b','2026-10-29T03:00:00.000Z'),row('c','2026-10-29T02:59:59.999Z','2026-12-29T12:00:00Z'),row('d',null,'2026-11-15T12:00:00Z'),row('e','2026-12-12T12:00:00Z',undefined,{restaurant_id:'r2'}),row('f','2026-12-12T12:00:00Z',undefined,{estado:'PENDIENTE'}),row('g',null,'2026-10-28T12:00:00Z')]
  const fake=fakeClient(rows)
  assert.deepEqual((await fetchPaidHistory(fake,'r1',now,2)).map(r=>r.id),['a','b','d'])
  assert.deepEqual(fake.calls[0].order,[['fecha_pago',{ascending:false,nullsFirst:false}],['id',{ascending:false}]])
})

test('más de 1000 cobros y límite menor del servidor no truncan historial',async()=>{
  const rows=Array.from({length:1231},(_,i)=>row(String(i).padStart(5,'0'),'2026-11-28T10:00:00Z'))
  const fake=fakeClient(rows,100);const found=await fetchPaidHistory(fake,'r1',now,250)
  assert.equal(found.length,1231);assert.equal(new Set(found.map(r=>r.id)).size,1231)
  assert.equal(found[0].id,'01230');assert.equal(found.at(-1).id,'00000')
})

test('error en cualquier página no entrega resultados parciales',async()=>{
  const fake=fakeClient([row('1','2026-11-28T10:00:00Z'),row('2','2026-11-27T10:00:00Z')],1,1)
  await assert.rejects(fetchPaidHistory(fake,'r1',now,2),/red/)
})
