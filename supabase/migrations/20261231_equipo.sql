begin;
create extension if not exists pg_net with schema extensions;
create table if not exists public.equipo_accesos (
 id uuid primary key default gen_random_uuid(),
 restaurant_id uuid not null references public.restaurants(id) on delete cascade,
 desde time not null, hasta time not null, check(desde<>hasta),
 nombre text not null, clave text not null, creado timestamptz not null default now(),
 intentos int not null default 0, inicio timestamptz not null default now()
);
create index if not exists equipo_por_local on public.equipo_accesos(restaurant_id);
create table if not exists public.equipo_sesiones (
 huella text primary key,
 acceso uuid not null references public.equipo_accesos(id) on delete cascade,
 vence timestamptz not null,
 suscripcion jsonb
);
create index if not exists equipo_por_acceso on public.equipo_sesiones(acceso,vence);
create unique index if not exists equipo_dispositivo on public.equipo_sesiones((suscripcion->>'endpoint')) where suscripcion is not null;
create table if not exists public.equipo_push (
 id int primary key check(id=1), publica text not null, privada text not null
);
create table if not exists public.equipo_avisos (
 evento uuid primary key default gen_random_uuid(), restaurant_id uuid not null, creado timestamptz not null default now()
);
alter table public.equipo_accesos enable row level security;
alter table public.equipo_sesiones enable row level security;
alter table public.equipo_push enable row level security;
alter table public.equipo_avisos enable row level security;
revoke all on public.equipo_accesos, public.equipo_sesiones, public.equipo_push, public.equipo_avisos from public, anon, authenticated;
grant select,insert,update,delete on public.equipo_accesos, public.equipo_sesiones, public.equipo_push, public.equipo_avisos to service_role;

create or replace function public.equipo_intento(enlace uuid) returns boolean language sql set search_path = '' as $$
 with permitido as (
 update public.equipo_accesos set
 intentos=case when inicio<now()-interval '10 minutes' then 1 else intentos+1 end,
 inicio=case when inicio<now()-interval '10 minutes' then now() else inicio end
 where id=enlace and (intentos<8 or inicio<now()-interval '10 minutes') returning id
 ) select exists(select from permitido);
$$;
revoke all on function public.equipo_intento(uuid) from public,anon,authenticated;
grant execute on function public.equipo_intento(uuid) to service_role;

-- Inicio incluido, salida excluida. También admite turnos que cruzan la medianoche.
create or replace function public.equipo_fin(desde time,hasta time, instante timestamptz)
returns timestamptz language sql stable strict set search_path='' as $$
 with local as (select instante at time zone 'America/Asuncion' as hora)
 select case when
 (desde<hasta and hora::time>=desde and hora::time<hasta)
 or (desde>hasta and (hora::time>=desde or hora::time<hasta))
 then (hora::date + (case when hora::time>=hasta then 1 else 0 end) + hasta)
 at time zone 'America/Asuncion' end from local;
$$;
create or replace function public.equipo_plazo(firma text)
returns bigint language sql volatile set search_path='' as $$
 select floor(extract(epoch from (least(s.vence,f.fin)-clock_timestamp()))*1000)::bigint
 from public.equipo_sesiones s join public.equipo_accesos a on s.acceso=a.id
 join public.restaurants r on r.id=a.restaurant_id
 cross join lateral (select public.equipo_fin(a.desde,a.hasta,clock_timestamp()) as fin) f
 where s.huella=firma and s.vence>clock_timestamp() and f.fin is not null and r.activo and not coalesce(r.en_mantenimiento,false);
$$;
create or replace function public.equipo_avanzar(firma text,pedido uuid,anterior text,destino text)
returns boolean language plpgsql set search_path='' as $$
declare elegido public.orders.estado%type;
begin
 if not ((anterior='NUEVO' and destino in ('PREPARANDO','LISTO','ENTREGADO'))
 or (anterior='PREPARANDO' and destino in ('LISTO','ENTREGADO'))
 or (anterior='LISTO' and destino='ENTREGADO')) then return false; end if;
 elegido:=destino;
 update public.orders o set estado=elegido,
 tiempo_inicio_preparacion=case when anterior='NUEVO' then now() else o.tiempo_inicio_preparacion end,
 tiempo_listo=case when anterior<>'LISTO' and destino in ('LISTO','ENTREGADO') then now() else o.tiempo_listo end
 from public.equipo_sesiones s join public.equipo_accesos a on a.id=s.acceso
 where s.huella=firma and o.id=pedido and o.restaurant_id=a.restaurant_id and o.estado::text=anterior
 and o.created_at>=now()-interval '48 hours' and public.equipo_plazo(firma)>0;
 return found;
end;
$$;
revoke all on function public.equipo_fin(time,time,timestamptz), public.equipo_plazo(text), public.equipo_avanzar(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.equipo_fin(time,time,timestamptz), public.equipo_plazo(text), public.equipo_avanzar(text,uuid,text,text) to service_role;


-- Solo se envía un identificador de un solo uso y nunca datos de clientes.
create or replace function public.equipo_notificar() returns trigger language plpgsql security definer set search_path='' as $$
declare token uuid;
begin
 if exists(select 1 from public.equipo_sesiones s join public.equipo_accesos a on s.acceso=a.id
 where a.restaurant_id=new.restaurant_id and s.vence>now() and public.equipo_fin(a.desde,a.hasta,clock_timestamp()) is not null and s.suscripcion is not null) then
   delete from public.equipo_avisos where creado < now()-interval '15 minutes';
   insert into public.equipo_avisos(restaurant_id) values (new.restaurant_id) returning evento into token;
   perform net.http_post(url:='https://www.agenciaviapy.com/api/equipo',
   body:=jsonb_build_object('action','push','event',token),timeout_milliseconds:=15000);
 end if;
 return new;
exception when others then
 raise warning 'Avisos de pedidos no disponibles (%)',sqlstate;
 return new;
end;
$$;
revoke all on function public.equipo_notificar() from public,anon,authenticated;
create or replace trigger equipo_avisar_nuevo after insert on public.orders for each row
 when (new.estado in ('NUEVO','PREPARANDO')) execute function public.equipo_notificar();
notify pgrst,'reload schema';
commit;
