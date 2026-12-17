-- ============================================================
-- CANCELACIONES — el cliente puede cancelar su pedido hasta que se entrega
-- Pegar todo en Supabase → SQL Editor → Run.
-- Solo AGREGA cosas: no borra ni modifica pedidos existentes.
-- Se puede correr más de una vez sin problema.
-- Pasos y explicación en docs/CANCELACIONES.md
-- ============================================================

-- Clave secreta de cada pedido: la genera el navegador del cliente al confirmar y la guarda en ese navegador.
-- Sirve para que alguien que compró sin cuenta pueda ver el estado y cancelar SOLO su pedido.
alter table public.orders add column if not exists clave_cliente      text;
alter table public.orders add column if not exists cancelado_en       timestamptz;
alter table public.orders add column if not exists motivo_cancelacion text;

-- Si la tabla tiene una regla que limita los estados posibles, se rehace sumando "Cancelado por el cliente".
-- (Si no tiene ninguna, esto no hace nada.)
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.orders'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%status%'
             and pg_get_constraintdef(oid) not ilike '%Cancelado por el cliente%'
  loop
    execute format('alter table public.orders drop constraint %I', c.conname);
    execute format('alter table public.orders add constraint %I check (status is null or status in '
      '(''Pendiente'', ''Recibido'', ''En preparación'', ''En camino'', ''Entregado'', ''Cancelado'', ''Cancelado por el cliente'')) not valid', c.conname);
  end loop;
end $$;

-- Estados en los que el cliente puede cancelar: recién hecho o en preparación ("En camino" y "Entregado" no).
-- Para cambiarlo, tocar esta lista y volver a correr el archivo.
create or replace function public.estados_cancelables()
returns text[]
language sql immutable
as $$ select array['Recibido', 'En preparación'] $$;

-- ¿El que pide es el dueño del pedido? Con sesión: su cuenta. Sin sesión: la clave del pedido.
create or replace function public.es_duenio_pedido(o public.orders, p_clave text)
returns boolean
language sql stable
as $$
  select (auth.uid() is not null and o.user_id = auth.uid())
      or (coalesce(p_clave, '') <> '' and o.clave_cliente = p_clave)
$$;

-- Estado de un pedido para su dueño (lo usan los que compraron sin cuenta, que no pueden leer la tabla).
create or replace function public.estado_pedido(p_id text, p_clave text default null)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'estado',      o.status,
    'cancelable',  o.clave_cliente is not null and o.status = any (public.estados_cancelables())
  )
  from public.orders o
  where o.id::text = p_id and public.es_duenio_pedido(o, p_clave)
$$;

-- Cancela el pedido si es del que lo pide y todavía no se entregó.
-- Devuelve { ok, estado }: ok=false si no existe / no es suyo, o si ya cambió a un estado que no se puede cancelar.
create or replace function public.cancelar_pedido(p_id text, p_clave text default null, p_motivo text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  o public.orders;
begin
  select * into o from public.orders where id::text = p_id for update;
  if not found or not public.es_duenio_pedido(o, p_clave) then
    return jsonb_build_object('ok', false, 'estado', null);
  end if;
  if o.status = 'Cancelado por el cliente' then
    return jsonb_build_object('ok', true, 'estado', o.status);
  end if;
  -- Solo pedidos nuevos (con clave) y en un estado cancelable: los viejos que quedaron en "Recibido" no.
  if o.clave_cliente is null or not (o.status = any (public.estados_cancelables())) then
    return jsonb_build_object('ok', false, 'estado', o.status);
  end if;
  update public.orders
     set status = 'Cancelado por el cliente',
         cancelado_en = now(),
         motivo_cancelacion = nullif(left(trim(coalesce(p_motivo, '')), 300), '')
   where id::text = p_id;
  return jsonb_build_object('ok', true, 'estado', 'Cancelado por el cliente');
end
$$;

revoke all on function public.es_duenio_pedido(public.orders, text) from public;
revoke all on function public.estado_pedido(text, text)            from public;
revoke all on function public.cancelar_pedido(text, text, text)    from public;
grant execute on function public.estado_pedido(text, text)         to anon, authenticated;
grant execute on function public.cancelar_pedido(text, text, text) to anon, authenticated;

-- Control: tiene que mostrar las 3 columnas nuevas.
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'orders'
   and column_name in ('clave_cliente', 'cancelado_en', 'motivo_cancelacion');
