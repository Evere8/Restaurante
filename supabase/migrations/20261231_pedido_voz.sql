begin;
-- Solo el servidor con la sesión de personal verificada puede usar esta función.
-- La clave de cada revisión confirmada hace que un reintento sea idempotente.
create table if not exists public.voz_confirmaciones (
  clave uuid primary key, local_id uuid not null, personal uuid not null,
  huella text not null, pedido uuid not null unique, creado timestamptz not null default now()
);
alter table public.voz_confirmaciones enable row level security;
revoke all on public.voz_confirmaciones from public, anon, authenticated;
grant select, insert on public.voz_confirmaciones to service_role;

create or replace function public.confirmar_pedido_voz(
  p_clave uuid, p_local uuid, p_usuario uuid, p_huella text, p_pedido jsonb
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  pid uuid := gen_random_uuid();
  anterior public.voz_confirmaciones%rowtype;
  linea jsonb;
  importe numeric := 0;
  pago text := nullif(p_pedido->>'metodo','');
  estado_inicial text := p_pedido->>'estado';
begin
  insert into public.voz_confirmaciones(clave,local_id,personal,huella,pedido)
  values(p_clave,p_local,p_usuario,p_huella,pid) on conflict (clave) do nothing;
  if not found then
    select * into anterior from public.voz_confirmaciones where clave=p_clave;
    if anterior.local_id=p_local and anterior.personal=p_usuario and anterior.huella=p_huella then
      return anterior.pedido;
    end if;
    raise exception 'VOZ_DUPLICADO';
  end if;
  if not coalesce(estado_inicial in ('NUEVO','PREPARANDO') and
    p_pedido->>'tipo' in ('SALA','PARA_LLEVAR','DELIVERY') and
    (pago is null or pago in ('EFECTIVO','TARJETA_DEBITO','TARJETA_CREDITO','QR')) and
    jsonb_array_length(p_pedido->'items') between 1 and 50 and
    (p_pedido->>'total')::numeric>0,false) then raise exception 'PEDIDO_INVALIDO'; end if;

  insert into public.orders(id,restaurant_id,customer_nombre,tipo,mesa,estado,subtotal,total,
     tiempo_inicio_preparacion,metodo_pago,fecha_pago,nota_cocina)
  values(pid,p_local,nullif(p_pedido->>'nombre',''),p_pedido->>'tipo',nullif(p_pedido->>'mesa',''),
    estado_inicial,(p_pedido->>'total')::numeric,(p_pedido->>'total')::numeric,
    case when estado_inicial='PREPARANDO' then now() end,pago,
    case when pago is not null then now() end,nullif(p_pedido->>'nota',''));

  for linea in select value from jsonb_array_elements(p_pedido->'items') loop
    if not exists(select from public.menu_items m where m.id=(linea->>'id')::uuid
      and m.disponible and m.restaurant_id=p_local and m.precio_base>=0)
      or not coalesce((linea->>'cantidad')::int between 1 and 99 and
        (linea->>'precio')::numeric>=0,false) then raise exception 'PEDIDO_INVALIDO'; end if;
    insert into public.order_items(order_id,menu_item_id,nombre_item_snapshot,precio_unitario,cantidad,total_item)
    values(pid,(linea->>'id')::uuid,linea->>'nombre',(linea->>'precio')::numeric,
      (linea->>'cantidad')::int,(linea->>'cantidad')::int*(linea->>'precio')::numeric);
    importe:=importe+(linea->>'cantidad')::int*(linea->>'precio')::numeric;
  end loop;
  if importe is distinct from (p_pedido->>'total')::numeric then raise exception 'PEDIDO_INVALIDO'; end if;
  return pid;
end;
$$;
revoke all on function public.confirmar_pedido_voz(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.confirmar_pedido_voz(uuid,uuid,uuid,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
