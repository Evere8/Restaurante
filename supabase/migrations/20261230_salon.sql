-- Instalar una sola vez en la base del CRM. Solo el backend accede a estas tablas.
begin;
-- Algunas instalaciones más antiguas no tienen aún las columnas de cuentas separadas.
alter table public.orders
  add column if not exists origen text,
  add column if not exists nombre_cuenta text,
  add column if not exists grupo_mesa_id uuid;
create table if not exists public.salon_mesas (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants on delete cascade,
  mesa text not null check (length(mesa) between 1 and 32),
  token uuid not null unique default gen_random_uuid(),
  unique(restaurant_id,mesa)
);
create table if not exists public.salon_redes (
  restaurant_id uuid primary key references public.restaurants on delete cascade,
  maps text not null default '', instagram text not null default '', facebook text not null default ''
);
create table if not exists public.salon_sesiones (
  huella text primary key, usuario uuid not null references public.users on delete cascade,
  vence timestamptz not null default now()+ interval '24 hours'
);
create index if not exists salon_sesiones_vence on public.salon_sesiones(vence);
-- El comprobante privado de la visita se genera en el dispositivo, nunca en el QR impreso.
create table if not exists public.salon_visitas (
  pedido uuid primary key references public.orders on delete cascade,
  restaurant_id uuid not null references public.restaurants on delete cascade,
  huella text not null, creado timestamptz not null default now()
);
create index if not exists salon_visitas_clave on public.salon_visitas(restaurant_id,huella);
create table if not exists public.salon_envios (
  restaurant_id uuid not null references public.restaurants on delete cascade,
  clave uuid not null, huella text not null, creado timestamptz not null default now(),
  primary key(restaurant_id,clave)
);
create table if not exists public.salon_avisos (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants on delete cascade,
  mesa text not null, tipo text not null check(tipo in ('MOZO','CUENTA')),
  pedido uuid references public.orders on delete cascade, metodo text,
  ruc text, razon text, creado timestamptz not null default now(),
  atendido timestamptz, atendido_por uuid references public.users on delete set null,
  check ((tipo='MOZO' and pedido is null) or (tipo='CUENTA' and pedido is not null))
);
create unique index if not exists salon_llamada_abierta on public.salon_avisos(restaurant_id,mesa) where tipo='MOZO' and atendido is null;
create unique index if not exists salon_cuenta_unica on public.salon_avisos(pedido) where tipo='CUENTA';
create index if not exists salon_avisos_abiertos on public.salon_avisos(restaurant_id,creado desc);
do $$
declare nombre text;
begin
 foreach nombre in array array['salon_mesas','salon_redes','salon_sesiones','salon_visitas','salon_envios','salon_avisos'] loop
  execute format('alter table public.%I enable row level security',nombre);
  execute format('revoke all on public.%I from public, anon, authenticated',nombre);
  execute format('grant select,insert,update,delete on public.%I to service_role',nombre);
 end loop;
end $$;

-- Se recibe el carrito valorizado y validado por el servidor. Todas las cuentas
-- y sus líneas se guardan en una sola transacción, incluso cuando se reintenta.
create or replace function public.salon_pedir(
 p_local uuid, p_huella text, p_clave uuid, p_mesa text, p_tipo text,
 p_cliente text, p_cuentas jsonb, p_ampliar uuid, p_token uuid
) returns boolean language plpgsql security invoker set search_path='' as $$
declare
 cuenta jsonb; linea jsonb; pid uuid; grupo uuid; base numeric; importe numeric;
begin
 if p_token is not null then
   perform 1 from public.salon_mesas where restaurant_id=p_local and token=p_token and mesa=p_mesa for share;
   if not found then raise exception 'QR_INVALIDO'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_huella,0));
 insert into public.salon_envios(restaurant_id,clave,huella) values(p_local,p_clave,p_huella)
 on conflict do nothing;
 if not found then
   if exists(select 1 from public.salon_envios where restaurant_id=p_local and clave=p_clave and huella=p_huella)
     then return true; end if;
   raise exception 'ENVIO_INVALIDO';
 end if;
 if jsonb_array_length(p_cuentas) not between 1 and 12 then raise exception 'CARRITO_INVALIDO'; end if;
 if jsonb_array_length(p_cuentas)>1 then grupo:=gen_random_uuid(); end if;
 if p_ampliar is null and exists(select 1 from public.salon_visitas v join public.orders o on o.id=v.pedido
    where v.huella=p_huella and v.restaurant_id=p_local and o.estado not in ('PAGADO','CANCELADO'))
    then raise exception 'CUENTA_ACTIVA'; end if;
 for cuenta in select value from jsonb_array_elements(p_cuentas) loop
   base:=0;
   if p_ampliar is not null then
     select o.id,o.total into pid,base from public.orders o join public.salon_visitas v on v.pedido=o.id
        where o.restaurant_id=p_local and v.huella=p_huella and o.id=p_ampliar and o.mesa=p_mesa
          and o.estado='ENTREGADO' and o.metodo_pago is null for update of o;
     if not found or grupo is not null or exists(select 1 from public.salon_avisos where pedido=pid)
       then raise exception 'CUENTA_CERRADA'; end if;
   else
     insert into public.orders(restaurant_id,tipo,mesa,estado,origen,nota_cliente,nombre_cuenta,grupo_mesa_id,subtotal,total)
       values(p_local,p_tipo,p_mesa,'NUEVO','DIGITAL',nullif(concat_ws(' · ', 'Cuenta de: '||nullif(cuenta->>'nombre',''),
       'Cliente: '||nullif(p_cliente,'')),''),nullif(cuenta->>'nombre',''),grupo,0,0) returning id into pid;
     insert into public.salon_visitas(pedido,restaurant_id,huella) values(pid,p_local,p_huella);
   end if;
   if jsonb_array_length(cuenta->'items')<1 then raise exception 'CARRITO_INVALIDO'; end if;
   for linea in select value from jsonb_array_elements(cuenta->'items') loop
     importe:=(linea->>'precio')::numeric * (linea->>'cantidad')::integer;
     insert into public.order_items(order_id,menu_item_id,nombre_item_snapshot,precio_unitario,cantidad,total_item)
       values(pid,(linea->>'id')::uuid, (case when p_ampliar is not null then '🆕 ' else '' end)|| (linea->>'nombre'),
        (linea->>'precio')::numeric,(linea->>'cantidad')::integer,importe);
     base:=base+importe;
   end loop;
   update public.orders set subtotal=base,total=base,estado='NUEVO',tiempo_inicio_preparacion=null,tiempo_listo=null where id=pid;
 end loop;
 return true;
end $$;

create or replace function public.salon_avisar(
 p_local uuid, p_token uuid, p_pedido uuid, p_huella text, p_tipo text,
 p_metodo text, p_ruc text, p_razon text
) returns text language plpgsql security invoker set search_path='' as $$
declare n text; est text; anterior public.salon_avisos; mesa_qr text;
begin
 if p_token is not null then
   select mesa into mesa_qr from public.salon_mesas where restaurant_id=p_local and token=p_token for update;
   if not found then raise exception 'QR_INVALIDO'; end if;
 end if;
 if p_pedido is not null then
   select o.mesa,o.estado into n,est from public.orders o join public.salon_visitas v on v.pedido=o.id
   where o.id=p_pedido and o.restaurant_id=p_local and v.huella=p_huella and o.estado not in ('PAGADO','CANCELADO')
    for update of o;
   if not found or (mesa_qr is not null and n<>mesa_qr) then raise exception 'PEDIDO_INVALIDO'; end if;
 else n:=mesa_qr; end if;
 if n is null then raise exception 'QR_INVALIDO'; end if;
 if p_tipo='CUENTA' then
   if p_pedido is null or est is distinct from 'ENTREGADO' then raise exception 'NO_ENTREGADO'; end if;
   select * into anterior from public.salon_avisos where pedido=p_pedido;
   if found then return case when anterior.atendido is null then 'ENVIADO' else 'ATENDIDO' end; end if;
   insert into public.salon_avisos(restaurant_id,mesa,tipo,pedido,metodo,ruc,razon)
     values(p_local,n,p_tipo,p_pedido,p_metodo,p_ruc,p_razon);
 elsif p_tipo='MOZO' then
   update public.salon_avisos set atendido=now() where restaurant_id=p_local and mesa=n and tipo='MOZO'
     and atendido is null and creado<now()-interval '2 hours';
   select * into anterior from public.salon_avisos where restaurant_id=p_local and mesa=n and tipo='MOZO' order by creado desc limit 1;
   if found and anterior.atendido is null then return 'ENVIADO'; end if;
   if found and anterior.creado>now()-interval '30 seconds' then return 'ATENDIDO'; end if;
   insert into public.salon_avisos(restaurant_id,mesa,tipo) values(p_local,n,p_tipo) on conflict do nothing;
 else raise exception 'TIPO_INVALIDO'; end if;
 return 'ENVIADO';
end $$;

-- Limpieza desde el servidor sin elevar permisos en los cambios de estado del CRM.
create or replace function public.salon_limpiar(p_local uuid) returns void
 language plpgsql security invoker set search_path='' as $$
begin
 delete from public.salon_avisos a where a.restaurant_id=p_local and
   (a.creado<now()-interval '48 hours' or exists (
     select from public.orders o where o.id=a.pedido and
     (o.estado<>'ENTREGADO' or o.mesa is distinct from a.mesa or o.restaurant_id<>p_local)));
 delete from public.salon_envios where restaurant_id=p_local and creado<now()-interval '7 days';
 delete from public.salon_visitas v where restaurant_id=p_local and creado<now()-interval '7 days'
   and exists(select from public.orders o where o.id=v.pedido and o.estado in ('PAGADO','CANCELADO'));
 delete from public.salon_sesiones where vence<now();
end $$;
revoke execute on function public.salon_avisar, public.salon_pedir, public.salon_limpiar from public,anon,authenticated;
grant execute on function public.salon_avisar, public.salon_pedir, public.salon_limpiar to service_role;
commit;
