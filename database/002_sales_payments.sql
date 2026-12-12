-- =============================================================================
-- 002_sales_payments.sql  —  BORRADOR (Ulisses). NO EJECUTAR TODAVÍA.
-- =============================================================================
-- Estado: v0.3, validada en PostgreSQL 18 local (ver docs/migration-002-runbook.md).
-- NO se ha ejecutado en Supabase. Requiere aprobación del equipo antes de ejecutarse.
-- Ver docs/database-agreements.md (v0.3) y docs/migration-002-runbook.md.
--
-- Decisiones aplicadas en v0.3:
--   - sales.payment_reference se conserva TEMPORALMENTE como campo informativo;
--     payments es la fuente de verdad.
--   - Claves JSON de las RPC en snake_case (el contrato externo sigue pendiente de Verónica).
--   - Importes en bigint, con límite superior de entero seguro de JavaScript.
--   - create_sale EXIGE p_max_total_cents (el backend pasa MAX_SALE_TOTAL_CENTS; demo: 100000).
--   - Permisos de products: NO se tocan (coordinar con Martín).
--   - Bloqueo asesor por codi_qr_id en process_codi_webhook, finish_payment y
--     resolve_uncertain_payment; orden global: asesor(codi) -> ventas -> pagos -> eventos.
--   - finish_payment ante un codi_qr_id duplicado marca conciliación (QR_ID_CONFLICT) y
--     no lanza excepción, para que la marca persista y no se pueda crear otro QR.
--
-- Requisitos previos:
--   1. Ejecutar antes las consultas de solo lectura de
--      database/diagnostics/002_pre_check.sql y revisar su resultado.
--   2. Haber aplicado 001_products_sales.sql (tabla products, sales, sale_items).
--   3. Probar primero en una base de datos de prueba (ver database/tests/).
--
-- Qué hace:
--   - ALTER de sales y sale_items (sin DROP TABLE, sin TRUNCATE, sin CASCADE).
--   - Crea payments y payment_events.
--   - Crea las funciones RPC de ventas, pagos, webhooks y conciliación.
--   - Restricciones, índices, triggers, RLS y permisos.
--
-- Qué NO hace:
--   - No modifica products ni la migración 001 de Martín.
--   - No elimina datos. Las tablas existentes están vacías según el responsable
--     de Supabase; aun así las sentencias son seguras si hubiera filas (ver
--     comentarios en cada bloque).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Función de actualización de updated_at (idempotente; misma firma que 001).
--    Se redefine con search_path vacío. El trigger de products ya existe en 001.
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- -----------------------------------------------------------------------------
-- 1. sales: folio, estados, importes, cliente y columnas nuevas
-- -----------------------------------------------------------------------------

-- 1.1 Folio: identity existente (001). Se limita a 7 dígitos porque numRef de pey
--     acepta ^[0-9]{1,7}$. Si el folio no fuera identity, la migración se detiene.
do $$
begin
  if exists (
    select 1 from pg_attribute
     where attrelid = 'public.sales'::regclass
       and attname = 'folio'
       and attidentity <> ''
  ) then
    alter table public.sales alter column folio set maxvalue 9999999;
  else
    raise exception 'sales.folio no es identity. Revisar database/diagnostics/002_pre_check.sql antes de continuar';
  end if;
end $$;

-- 1.2 Quitar restricciones CHECK de sales que afectan status, total o cliente.
--     Se buscan por contenido, no por nombre, porque PostgreSQL les asigna nombres automáticos.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.sales'::regclass and contype = 'c'
       and (pg_get_constraintdef(oid) ~* '\mstatus\M'
            or pg_get_constraintdef(oid) ~* '\mtotal_cents\M')
  loop
    execute format('alter table public.sales drop constraint %I', c.conname);
  end loop;
end $$;

-- 1.3 Columnas nuevas. Nulas o con valor por defecto: no reescriben datos de forma destructiva.
alter table public.sales add column if not exists expired_at timestamptz;
alter table public.sales add column if not exists currency   text not null default 'MXN';
alter table public.sales add column if not exists updated_at timestamptz not null default now();

-- 1.4 Restricciones nuevas (la tabla está vacía; si tuviera filas, las validaría).
alter table public.sales add constraint sales_status_check
  check (status in ('pending', 'paid', 'expired'));
alter table public.sales add constraint sales_total_range
  check (total_cents between 1 and 9007199254740991);  -- máximo entero seguro en JavaScript
alter table public.sales add constraint sales_currency_mxn
  check (currency = 'MXN');
alter table public.sales add constraint sales_paid_consistency
  check ((status = 'paid') = (paid_at is not null));
alter table public.sales add constraint sales_expired_consistency
  check (status <> 'expired' or expired_at is not null);
alter table public.sales add constraint sales_customer_name_len
  check (customer_name is null or char_length(customer_name) between 1 and 100);
alter table public.sales add constraint sales_customer_email_len
  check (customer_email is null or char_length(customer_email) <= 254);
alter table public.sales add constraint sales_customer_phone_format
  check (customer_phone is null or customer_phone ~ '^[0-9]{10}$');

-- 1.5 payment_reference (de 001) se conserva como copia informativa del pago que
--     pagó la venta. La fuente de verdad es payments.reference. Única por diseño,
--     porque la referencia contiene el folio. Decisión: se conserva temporalmente;
--     retirarla queda pendiente de aprobación.

-- 1.6 Índice de estado: 001 ya crea idx_sales_status. No se duplica.

-- -----------------------------------------------------------------------------
-- 2. sale_items: importes bigint, subtotal, unicidad por producto, FK restrict
-- -----------------------------------------------------------------------------

-- 2.1 Quitar CHECK previos de quantity y unit_price_cents (001).
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.sale_items'::regclass and contype = 'c'
       and (pg_get_constraintdef(oid) ~* '\mquantity\M'
            or pg_get_constraintdef(oid) ~* '\munit_price_cents\M')
  loop
    execute format('alter table public.sale_items drop constraint %I', c.conname);
  end loop;
end $$;

-- 2.2 Importes en bigint: el subtotal (cantidad x precio) puede superar integer.
alter table public.sale_items alter column unit_price_cents type bigint;

-- 2.3 Subtotal. Se rellena antes de imponer NOT NULL (no-op si la tabla está vacía).
alter table public.sale_items add column if not exists subtotal_cents bigint;
update public.sale_items
   set subtotal_cents = quantity::bigint * unit_price_cents
 where subtotal_cents is null;
alter table public.sale_items alter column subtotal_cents set not null;

alter table public.sale_items add constraint sale_items_quantity_range
  check (quantity between 1 and 99);
alter table public.sale_items add constraint sale_items_unit_price_positive
  check (unit_price_cents > 0);
alter table public.sale_items add constraint sale_items_subtotal_consistency
  check (subtotal_cents = quantity::bigint * unit_price_cents);

-- 2.4 Una línea por producto y venta. Falla si existieran duplicados (tabla vacía).
alter table public.sale_items add constraint sale_items_one_line_per_product
  unique (sale_id, product_id);

-- 2.5 FK de sale_items.sale_id: de CASCADE a RESTRICT. Con las funciones de
--     "sin borrado", un CASCADE podría borrar líneas de una venta pagada.
do $$
declare f record;
begin
  for f in
    select conname from pg_constraint
     where conrelid = 'public.sale_items'::regclass and contype = 'f'
       and confrelid = 'public.sales'::regclass and confdeltype = 'c'
  loop
    execute format('alter table public.sale_items drop constraint %I', f.conname);
  end loop;
end $$;
alter table public.sale_items add constraint sale_items_sale_id_fkey
  foreign key (sale_id) references public.sales (id) on delete restrict;

-- -----------------------------------------------------------------------------
-- 3. payments
-- -----------------------------------------------------------------------------
create table if not exists public.payments (
  id                    uuid primary key default gen_random_uuid(),
  sale_id               uuid not null references public.sales (id) on delete restrict,
  reference             text not null unique
                        check (reference ~ '^PAY-[0-9]{6,7}-[0-9]+$'),
  num_ref               text not null check (num_ref ~ '^[0-9]{1,7}$'),
  status                text not null
                        check (status in ('creating', 'active', 'expired', 'paid', 'error')),
  amount_cents          bigint not null check (amount_cents between 1 and 9007199254740991),
  expiration_seconds    integer not null check (expiration_seconds >= 360),
  requested_at          timestamptz not null,
  codi_qr_id            text unique,
  qr_string             text,
  qr_image              text,
  expires_at            timestamptz,
  paid_at               timestamptz,
  needs_reconciliation  boolean not null default false,
  reconciliation_reason text check (reconciliation_reason in ('unknown_result', 'stale_creating')),
  last_error_code       text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint payments_reconciliation_consistency
    check (needs_reconciliation = (reconciliation_reason is not null)),
  constraint payments_reconciliation_only_creating
    check (not needs_reconciliation or status = 'creating'),
  constraint payments_creating_fields
    check (status <> 'creating' or codi_qr_id is null),
  constraint payments_qr_fields
    check (status not in ('active', 'expired', 'paid') or (codi_qr_id is not null and expires_at is not null)),
  constraint payments_paid_fields
    check (status <> 'paid' or (codi_qr_id is not null and paid_at is not null and needs_reconciliation = false)),
  constraint payments_error_fields
    check (status <> 'error' or (codi_qr_id is null and needs_reconciliation = false))
);

-- Un solo intento abierto por venta: evita QR duplicados (doble clic, reintentos).
create unique index if not exists payments_one_open_per_sale
  on public.payments (sale_id) where status in ('creating', 'active');
create index if not exists payments_sale_id_idx
  on public.payments (sale_id, created_at);
create index if not exists payments_active_expiry_idx
  on public.payments (expires_at) where status = 'active';
create index if not exists payments_creating_requested_idx
  on public.payments (requested_at) where status = 'creating';

-- -----------------------------------------------------------------------------
-- 4. payment_events: cada notificación verificada de pey
-- -----------------------------------------------------------------------------
create table if not exists public.payment_events (
  provider_event_id  text primary key check (char_length(provider_event_id) between 1 and 64),
  event_type         text not null,
  codi_qr_id         text,
  amount_cents       bigint check (amount_cents is null or amount_cents between 1 and 9007199254740991),
  paid_at            timestamptz,
  payment_id         uuid references public.payments (id) on delete restrict,
  sale_id            uuid references public.sales (id) on delete restrict,
  outcome            text not null
                     check (outcome in ('applied', 'extra_payment', 'mismatch', 'unmatched', 'ignored')),
  was_late           boolean not null default false,
  signature_verified boolean not null check (signature_verified = true),
  payload            jsonb,
  received_at        timestamptz not null default now(),

  constraint payment_events_codi_fields
    check (event_type <> 'codi.qr.payment_received'
           or (codi_qr_id is not null and amount_cents is not null and paid_at is not null)),
  constraint payment_events_applied_links
    check (outcome <> 'applied' or (payment_id is not null and sale_id is not null)),
  constraint payment_events_late_only_applied
    check (was_late = false or outcome = 'applied')
);

create index if not exists payment_events_unmatched_idx
  on public.payment_events (codi_qr_id) where outcome = 'unmatched';
create index if not exists payment_events_payment_idx
  on public.payment_events (payment_id);

-- -----------------------------------------------------------------------------
-- 5. Triggers: updated_at, inmutabilidad de importes y prohibición de borrado
-- -----------------------------------------------------------------------------
drop trigger if exists sales_set_updated_at on public.sales;
create trigger sales_set_updated_at before update on public.sales
  for each row execute function public.set_updated_at();

drop trigger if exists payments_set_updated_at on public.payments;
create trigger payments_set_updated_at before update on public.payments
  for each row execute function public.set_updated_at();

-- Una función por tabla: plpgsql valida los campos de NEW según el tipo de fila,
-- así que no se pueden mezclar campos de sales y payments en la misma función.
create or replace function public.forbid_sales_money_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.total_cents <> old.total_cents or new.folio <> old.folio then
    raise exception 'MONEY_IMMUTABLE' using errcode = 'PX013';
  end if;
  return new;
end $$;

create or replace function public.forbid_payment_money_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.amount_cents <> old.amount_cents
     or new.num_ref <> old.num_ref or new.reference <> old.reference then
    raise exception 'MONEY_IMMUTABLE' using errcode = 'PX013';
  end if;
  return new;
end $$;

drop trigger if exists sales_money_immutable on public.sales;
create trigger sales_money_immutable before update on public.sales
  for each row execute function public.forbid_sales_money_change();
drop trigger if exists payments_money_immutable on public.payments;
create trigger payments_money_immutable before update on public.payments
  for each row execute function public.forbid_payment_money_change();

create or replace function public.forbid_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'DELETE_NOT_ALLOWED' using errcode = 'PX014';
end $$;

drop trigger if exists sales_no_delete on public.sales;
create trigger sales_no_delete before delete on public.sales
  for each row execute function public.forbid_delete();
drop trigger if exists sale_items_no_delete on public.sale_items;
create trigger sale_items_no_delete before delete on public.sale_items
  for each row execute function public.forbid_delete();
drop trigger if exists payments_no_delete on public.payments;
create trigger payments_no_delete before delete on public.payments
  for each row execute function public.forbid_delete();
drop trigger if exists payment_events_no_delete on public.payment_events;
create trigger payment_events_no_delete before delete on public.payment_events
  for each row execute function public.forbid_delete();

-- -----------------------------------------------------------------------------
-- 6. Funciones RPC
--    Convención: security definer, search_path vacío, nombres calificados,
--    errores con SQLSTATE PXnnn (ver tabla 7.11 de database-agreements.md).
--    Orden de bloqueo global: sales -> payments -> payment_events.
--    Claves JSON internas en snake_case (PENDIENTE DE APROBACIÓN, ver informe).
-- -----------------------------------------------------------------------------

-- 6.1 create_sale -------------------------------------------------------------
-- p_items: [{"productId": "uuid", "quantity": 2}, ...]
-- p_customer: {"name"?, "email"?, "phone"?} o null. No se devuelve.
create or replace function public.create_sale(
  p_customer        jsonb,
  p_items           jsonb,
  p_max_total_cents bigint default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  itm        record;
  pid_text   text;
  qty_text   text;
  r          record;
  p          record;
  v_lines    jsonb := '[]'::jsonb;
  v_line     jsonb;
  v_total    bigint := 0;
  v_sub      bigint;
  v_sale_id  uuid;
  v_folio    bigint;
  v_created  timestamptz;
  v_name     text;
  v_email    text;
  v_phone    text;
  v_count    integer;
begin
  -- El límite de total es obligatorio: el backend debe pasar MAX_SALE_TOTAL_CENTS en cada
  -- llamada. Así una venta no se crea sin límite aunque el backend olvide validarlo.
  if p_max_total_cents is null or p_max_total_cents < 1 then
    raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
  end if;

  -- Validación de la forma de los ítems
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count < 1 or v_count > 50 then
    raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
  end if;

  for itm in select x.value as value from jsonb_array_elements(p_items) as x loop
    if jsonb_typeof(itm.value) <> 'object' then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;
    pid_text := itm.value->>'productId';
    qty_text := itm.value->>'quantity';
    if pid_text is null or pid_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;
    -- Dos IF separados: el cast a integer solo ocurre si el formato ya fue validado.
    if jsonb_typeof(itm.value->'quantity') is distinct from 'number'
       or qty_text is null or qty_text !~ '^[0-9]{1,2}$' then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;
    if qty_text::integer < 1 or qty_text::integer > 99 then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;
  end loop;

  -- Cliente opcional
  if p_customer is not null then
    if jsonb_typeof(p_customer) <> 'object' then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;
    v_name  := nullif(btrim(p_customer->>'name'), '');
    v_email := nullif(btrim(p_customer->>'email'), '');
    v_phone := nullif(btrim(p_customer->>'phone'), '');
    if v_name is not null and char_length(v_name) > 100 then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;
    if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;
    if v_phone is not null and v_phone !~ '^[0-9]{10}$' then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;
  end if;

  -- Fusionar líneas repetidas y leer precios vigentes con FOR SHARE.
  -- Orden por product_id: bloqueo determinista (evita deadlocks entre ventas).
  for r in
    select (x.value->>'productId')::uuid as product_id,
           sum((x.value->>'quantity')::integer) as qty
      from jsonb_array_elements(p_items) as x
     group by 1
     order by 1
  loop
    if r.qty > 99 then
      raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
    end if;

    select pr.id, pr.name, pr.price_cents into p
      from public.products pr
     where pr.id = r.product_id and pr.active = true
       for share;
    if not found then
      raise exception 'PRODUCT_NOT_FOUND' using errcode = 'PX001';
    end if;

    v_sub := r.qty::bigint * p.price_cents::bigint;
    v_total := v_total + v_sub;
    v_line := jsonb_build_object(
      'product_id', p.id,
      'product_name', p.name,
      'quantity', r.qty,
      'unit_price_cents', p.price_cents,
      'subtotal_cents', v_sub
    );
    v_lines := v_lines || jsonb_build_array(v_line);
  end loop;

  if v_total < 1 or v_total > 9007199254740991 then
    raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
  end if;
  if p_max_total_cents is not null and v_total > p_max_total_cents then
    raise exception 'SALE_TOTAL_EXCEEDED' using errcode = 'PX012';
  end if;

  insert into public.sales (total_cents, customer_name, customer_email, customer_phone)
  values (v_total, v_name, v_email, v_phone)
  returning id, folio, created_at into v_sale_id, v_folio, v_created;

  for v_line in select * from jsonb_array_elements(v_lines) loop
    insert into public.sale_items
      (sale_id, product_id, product_name, quantity, unit_price_cents, subtotal_cents)
    values (
      v_sale_id,
      (v_line->>'product_id')::uuid,
      v_line->>'product_name',
      (v_line->>'quantity')::integer,
      (v_line->>'unit_price_cents')::bigint,
      (v_line->>'subtotal_cents')::bigint
    );
  end loop;

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'folio', lpad(v_folio::text, 6, '0'),
    'status', 'pending',
    'total_cents', v_total,
    'currency', 'MXN',
    'created_at', v_created,
    'items', v_lines
  );
end $$;

-- 6.2 reserve_payment ---------------------------------------------------------
-- Devuelve {ok: true, reused: true, ...} si hay QR vigente.
-- Devuelve {ok: false, code: 'SALE_EXPIRED'} sin excepción si el QR venció
-- (la expiración debe persistir, por eso no se lanza error).
create or replace function public.reserve_payment(
  p_sale_id            uuid,
  p_expiration_seconds integer
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s        record;
  p        record;
  v_n      integer;
  v_ref    text;
  v_num    text;
  v_new_id uuid;
begin
  if p_expiration_seconds is null or p_expiration_seconds < 360 then
    raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
  end if;

  select sl.id, sl.folio, sl.status, sl.total_cents into s
    from public.sales sl where sl.id = p_sale_id for update;
  if not found then
    raise exception 'SALE_NOT_FOUND' using errcode = 'PX002';
  end if;
  if s.status = 'paid' then
    raise exception 'SALE_NOT_PENDING' using errcode = 'PX003';
  end if;
  if s.status = 'expired' then
    raise exception 'SALE_EXPIRED' using errcode = 'PX004';
  end if;

  select pm.* into p from public.payments pm
   where pm.sale_id = p_sale_id and pm.status in ('creating', 'active')
     for update;

  if found and p.status = 'creating' then
    if p.needs_reconciliation then
      raise exception 'PAYMENT_PENDING_RECONCILIATION' using errcode = 'PX006';
    end if;
    raise exception 'PAYMENT_IN_PROGRESS' using errcode = 'PX005';
  end if;

  if found and p.status = 'active' then
    if p.expires_at > now() then
      return jsonb_build_object(
        'ok', true, 'reused', true,
        'payment_id', p.id, 'reference', p.reference, 'num_ref', p.num_ref,
        'amount_cents', p.amount_cents, 'codi_qr_id', p.codi_qr_id,
        'qr_string', p.qr_string, 'qr_image', p.qr_image, 'expires_at', p.expires_at
      );
    end if;
    -- QR vencido sin pago verificado: expirar pago y venta en la misma transacción.
    update public.payments set status = 'expired' where id = p.id;
    update public.sales set status = 'expired', expired_at = now()
     where id = p_sale_id and status = 'pending';
    return jsonb_build_object('ok', false, 'code', 'SALE_EXPIRED');
  end if;

  -- Una venta pendiente con un pago 'expired' indica una inconsistencia: no crear otro QR.
  if exists (select 1 from public.payments
              where sale_id = p_sale_id and status = 'expired') then
    raise exception 'PAYMENT_STATE_CONFLICT' using errcode = 'PX008';
  end if;

  select count(*) into v_n from public.payments where sale_id = p_sale_id;
  v_n := v_n + 1;
  v_num := s.folio::text;  -- sin ceros a la izquierda; folio <= 9999999
  v_ref := 'PAY-' || lpad(s.folio::text, 6, '0') || '-' || v_n;

  insert into public.payments
    (sale_id, reference, num_ref, status, amount_cents, expiration_seconds, requested_at)
  values
    (p_sale_id, v_ref, v_num, 'creating', s.total_cents, p_expiration_seconds, now())
  returning id into v_new_id;

  return jsonb_build_object(
    'ok', true, 'reused', false,
    'payment_id', v_new_id, 'reference', v_ref, 'num_ref', v_num,
    'amount_cents', s.total_cents, 'expiration_seconds', p_expiration_seconds
  );
end $$;

-- 6.3 finish_payment ----------------------------------------------------------
-- Registra el QR devuelto por pey. No cambia la venta.
create or replace function public.finish_payment(
  p_payment_id uuid,
  p_codi_qr_id text,
  p_qr_string  text,
  p_qr_image   text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p           record;
  v_sale_id   uuid;
  v_exp       timestamptz;
  v_reapplied integer;
  v_status    text;
  v_sale_st   text;
begin
  if p_codi_qr_id is null or char_length(p_codi_qr_id) not between 1 and 64 or p_qr_string is null then
    raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
  end if;

  select pm.sale_id into v_sale_id from public.payments pm where pm.id = p_payment_id;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'PX009';
  end if;

  -- Orden de bloqueo: asesor(codi) -> venta -> pago. El bloqueo asesor serializa este paso
  -- con process_codi_webhook y resolve_uncertain_payment para el mismo QR: así un webhook
  -- que llega mientras se vincula el QR nunca queda sin reevaluar.
  perform pg_advisory_xact_lock(hashtextextended('codi:' || p_codi_qr_id, 0));
  perform 1 from public.sales sl where sl.id = v_sale_id for update;
  select pm.* into p from public.payments pm where pm.id = p_payment_id for update;

  if p.status <> 'creating' or p.needs_reconciliation then
    raise exception 'PAYMENT_STATE_CONFLICT' using errcode = 'PX008';
  end if;

  begin
    update public.payments
       set status = 'active',
           codi_qr_id = p_codi_qr_id,
           qr_string = p_qr_string,
           qr_image = p_qr_image,
           expires_at = p.requested_at + p.expiration_seconds * interval '1 second'
     where id = p_payment_id
    returning expires_at into v_exp;
  exception when unique_violation then
    -- El codi_qr_id ya pertenece a otro pago. Se marca para conciliación SIN lanzar
    -- excepción (para que la marca persista). Con el intento en creating + marca,
    -- reserve_payment responde PX006 y no se genera otro QR hasta conciliar.
    update public.payments
       set needs_reconciliation = true,
           reconciliation_reason = 'unknown_result',
           last_error_code = 'QR_ID_CONFLICT'
     where id = p_payment_id;
    return jsonb_build_object(
      'ok', false, 'code', 'QR_ID_CONFLICT',
      'payment_id', p_payment_id, 'needs_reconciliation', true
    );
  end;

  -- Eventos que llegaron antes de que el QR quedara registrado.
  v_reapplied := public.reapply_unmatched_events(p_codi_qr_id);

  select pm.status into v_status from public.payments pm where pm.id = p_payment_id;
  select sl.status into v_sale_st from public.sales sl where sl.id = v_sale_id;

  return jsonb_build_object(
    'ok', true,
    'payment_id', p_payment_id, 'status', v_status, 'sale_status', v_sale_st,
    'codi_qr_id', p_codi_qr_id, 'qr_string', p_qr_string, 'qr_image', p_qr_image,
    'expires_at', v_exp, 'reapplied', v_reapplied
  );
end $$;

-- 6.4 fail_payment ------------------------------------------------------------
-- 'not_created': pey confirmó que no hubo QR -> status error (la venta sigue pending).
-- 'unknown'   : resultado incierto -> sigue creating, marcado para conciliación.
create or replace function public.fail_payment(
  p_payment_id uuid,
  p_outcome    text,
  p_error_code text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p record;
begin
  select pm.* into p from public.payments pm where pm.id = p_payment_id for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'PX009';
  end if;
  if p.status <> 'creating' or p.needs_reconciliation then
    raise exception 'PAYMENT_STATE_CONFLICT' using errcode = 'PX008';
  end if;

  if p_outcome = 'not_created' then
    update public.payments
       set status = 'error', last_error_code = left(coalesce(p_error_code, 'UNKNOWN'), 64)
     where id = p_payment_id;
    return jsonb_build_object('payment_id', p_payment_id, 'status', 'error');
  elsif p_outcome = 'unknown' then
    update public.payments
       set needs_reconciliation = true,
           reconciliation_reason = 'unknown_result',
           last_error_code = left(coalesce(p_error_code, 'UNKNOWN'), 64)
     where id = p_payment_id;
    return jsonb_build_object('payment_id', p_payment_id, 'status', 'creating',
                              'needs_reconciliation', true);
  end if;

  raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
end $$;

-- 6.5 mark_stale_creating_payments -------------------------------------------
-- Solo marca para revisión. Nunca cambia status ni decide el resultado.
create or replace function public.mark_stale_creating_payments(
  p_older_than interval default interval '2 minutes'
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_rows integer;
begin
  update public.payments
     set needs_reconciliation = true,
         reconciliation_reason = 'stale_creating'
   where status = 'creating'
     and needs_reconciliation = false
     and requested_at < now() - p_older_than;
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

-- 6.6 expire_stale_payments ---------------------------------------------------
-- Expira QR activos vencidos. Si la venta queda sin QR vigente, pasa a expired.
-- Bloquea ventas primero (orden global), luego pagos.
create or replace function public.expire_stale_payments(
  p_sale_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_sale  uuid;
  v_rows  integer;
  v_pe    integer := 0;
  v_se    integer := 0;
begin
  for v_sale in
    select sl.id from public.sales sl
     where (p_sale_id is null or sl.id = p_sale_id)
       and exists (select 1 from public.payments pm
                    where pm.sale_id = sl.id and pm.status = 'active' and pm.expires_at <= now())
     order by sl.id
       for update
  loop
    update public.payments
       set status = 'expired'
     where sale_id = v_sale and status = 'active' and expires_at <= now();
    get diagnostics v_rows = row_count;
    v_pe := v_pe + v_rows;

    update public.sales sl
       set status = 'expired', expired_at = now()
     where sl.id = v_sale
       and sl.status = 'pending'
       and not exists (select 1 from public.payments pm
                        where pm.sale_id = v_sale and pm.status = 'active' and pm.expires_at > now());
    get diagnostics v_rows = row_count;
    v_se := v_se + v_rows;
  end loop;

  return jsonb_build_object('payments_expired', v_pe, 'sales_expired', v_se);
end $$;

-- 6.7 process_codi_webhook ----------------------------------------------------
-- Punto de entrada. Solo lo llama el backend después de verificar la firma.
create or replace function public.process_codi_webhook(
  p_provider_event_id  text,
  p_event_type         text,
  p_codi_qr_id         text,
  p_amount_cents       bigint,
  p_paid_at            timestamptz,
  p_payload            jsonb,
  p_signature_verified boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_rows integer;
  v_sale_id uuid;
  v_is_codi boolean := (p_event_type = 'codi.qr.payment_received');
begin
  if p_signature_verified is distinct from true then
    raise exception 'SIGNATURE_NOT_VERIFIED' using errcode = 'PX007';
  end if;
  if p_provider_event_id is null or char_length(p_provider_event_id) not between 1 and 64 then
    raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
  end if;
  if v_is_codi and (p_codi_qr_id is null or char_length(p_codi_qr_id) not between 1 and 64
                    or p_amount_cents is null or p_amount_cents < 1 or p_paid_at is null) then
    raise exception 'VALIDATION_ERROR' using errcode = 'PX011';
  end if;

  -- Orden de bloqueo: asesor(codi) -> venta -> pago -> evento.
  -- Antes se insertaba el evento primero y la venta después, lo que invertía el orden global.
  -- El bloqueo asesor por QR serializa webhooks repetidos, la vinculación del QR
  -- (finish_payment) y la conciliación (resolve_uncertain_payment) del mismo QR.
  if v_is_codi then
    perform pg_advisory_xact_lock(hashtextextended('codi:' || p_codi_qr_id, 0));
    select pm.sale_id into v_sale_id from public.payments pm where pm.codi_qr_id = p_codi_qr_id;
    if found then
      perform 1 from public.sales sl where sl.id = v_sale_id for update;
    end if;
  end if;

  insert into public.payment_events
    (provider_event_id, event_type, codi_qr_id, amount_cents, paid_at,
     outcome, signature_verified, payload)
  values
    (p_provider_event_id, p_event_type,
     case when v_is_codi then p_codi_qr_id end,
     case when v_is_codi then p_amount_cents end,
     case when v_is_codi then p_paid_at end,
     case when v_is_codi then 'unmatched' else 'ignored' end,
     true, p_payload)
  on conflict (provider_event_id) do nothing;
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    return jsonb_build_object('outcome', 'duplicate');
  end if;
  if not v_is_codi then
    return jsonb_build_object('outcome', 'ignored');
  end if;

  return public.apply_codi_event(p_provider_event_id);
end $$;

-- 6.8 apply_codi_event (interna; sin GRANT a service_role) -------------------
create or replace function public.apply_codi_event(
  p_provider_event_id text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  e          record;
  pay        record;
  s          record;
  v_sale_id  uuid;
  v_outcome  text;
  v_was_late boolean := false;
  v_link     boolean;
begin
  select ev.* into e from public.payment_events ev
   where ev.provider_event_id = p_provider_event_id;
  if not found then
    raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
  end if;

  if e.event_type <> 'codi.qr.payment_received' then
    return jsonb_build_object('outcome', e.outcome);
  end if;
  -- Idempotente: un evento ya clasificado no cambia.
  if e.outcome <> 'unmatched' then
    return jsonb_build_object('outcome', e.outcome);
  end if;

  select pm.sale_id into v_sale_id from public.payments pm
   where pm.codi_qr_id = e.codi_qr_id;
  if not found then
    return jsonb_build_object('outcome', 'unmatched');
  end if;

  -- Orden de bloqueo: venta y luego pago.
  select sl.* into s from public.sales sl where sl.id = v_sale_id for update;
  select pm.* into pay from public.payments pm where pm.codi_qr_id = e.codi_qr_id for update;

  if e.amount_cents <> pay.amount_cents or pay.amount_cents <> s.total_cents then
    v_outcome := 'mismatch';
  elsif s.status = 'paid' then
    v_outcome := 'extra_payment';
  elsif s.status in ('pending', 'expired') and pay.status in ('active', 'expired') then
    v_outcome := 'applied';
  else
    v_outcome := 'unmatched';
  end if;

  if v_outcome = 'applied' then
    v_was_late := (s.status = 'expired') or (e.paid_at > pay.expires_at);

    update public.payments
       set status = 'paid', paid_at = e.paid_at
     where id = pay.id;

    update public.sales
       set status = 'paid', paid_at = e.paid_at, payment_reference = pay.reference
     where id = s.id;
  end if;

  v_link := v_outcome in ('applied', 'mismatch', 'extra_payment');

  update public.payment_events
     set outcome = v_outcome,
         was_late = v_was_late,
         payment_id = case when v_link then pay.id end,
         sale_id = case when v_link then s.id end
   where provider_event_id = e.provider_event_id;

  return jsonb_build_object(
    'outcome', v_outcome, 'sale_id', s.id, 'payment_id', pay.id, 'was_late', v_was_late
  );
end $$;

-- 6.9 resolve_uncertain_payment ----------------------------------------------
-- Solo con evidencia verificable. Nunca por tiempo ni por "no encontrado".
-- Evidencia (claves snake_case, PENDIENTE DE APROBACIÓN):
--   source = 'verified_webhook': provider_event_id, codi_qr_id, amount_cents, num_ref, sale_id
--   source = 'provider_lookup' : lookup_verified = 'true', codi_qr_id, qr_string, amount_cents, num_ref, sale_id
create or replace function public.resolve_uncertain_payment(
  p_payment_id uuid,
  p_evidence   jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_sale_id  uuid;
  s          record;
  pay        record;
  ev         record;
  v_src      text := p_evidence->>'source';
  v_codi     text := p_evidence->>'codi_qr_id';
  v_amt      text := p_evidence->>'amount_cents';
  v_reapplied integer := 0;
begin
  select pm.sale_id into v_sale_id from public.payments pm where pm.id = p_payment_id;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'PX009';
  end if;

  -- Orden de bloqueo: asesor(codi) -> venta -> pago -> eventos.
  if v_codi is null or char_length(v_codi) not between 1 and 64 then
    raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('codi:' || v_codi, 0));

  select sl.* into s from public.sales sl where sl.id = v_sale_id for update;
  select pm.* into pay from public.payments pm where pm.id = p_payment_id for update;

  if pay.status <> 'creating' or not pay.needs_reconciliation then
    raise exception 'PAYMENT_STATE_CONFLICT' using errcode = 'PX008';
  end if;

  -- Validaciones comunes de la evidencia
  if v_codi is null or char_length(v_codi) not between 1 and 64 then
    raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
  end if;
  if exists (select 1 from public.payments pm
              where pm.codi_qr_id = v_codi and pm.id <> pay.id) then
    raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
  end if;
  if v_amt is null or v_amt !~ '^[0-9]{1,16}$' or v_amt::bigint <> pay.amount_cents then
    raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
  end if;
  if p_evidence->>'num_ref' is distinct from pay.num_ref
     or p_evidence->>'sale_id' is distinct from pay.sale_id::text then
    raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
  end if;

  if v_src = 'verified_webhook' then
    select ev2.* into ev from public.payment_events ev2
     where ev2.provider_event_id = p_evidence->>'provider_event_id'
       and ev2.signature_verified = true
       and ev2.codi_qr_id = v_codi
       and ev2.amount_cents = pay.amount_cents
       and ev2.payment_id is null
       and ev2.outcome = 'unmatched';
    if not found then
      raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
    end if;
  elsif v_src = 'provider_lookup' then
    if p_evidence->>'lookup_verified' is distinct from 'true'
       or nullif(p_evidence->>'qr_string', '') is null then
      raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
    end if;
  else
    raise exception 'EVIDENCE_INVALID' using errcode = 'PX010';
  end if;

  update public.payments
     set status = 'active',
         codi_qr_id = v_codi,
         qr_string = coalesce(nullif(p_evidence->>'qr_string', ''), pay.qr_string),
         expires_at = pay.requested_at + pay.expiration_seconds * interval '1 second',
         needs_reconciliation = false,
         reconciliation_reason = null
   where id = pay.id;

  -- Reevaluar los eventos que llegaron antes de vincular el QR.
  v_reapplied := public.reapply_unmatched_events(v_codi);

  return jsonb_build_object('resolved', true, 'reapplied', v_reapplied);
end $$;

-- 6.10 reapply_unmatched_events (interna) ------------------------------------
-- Reevalúa los eventos 'unmatched' de un QR con las mismas reglas de apply_codi_event.
-- Solo la llaman finish_payment y resolve_uncertain_payment, que ya tienen los bloqueos.
create or replace function public.reapply_unmatched_events(
  p_codi_qr_id text
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r   record;
  v_n integer := 0;
begin
  for r in
    select ev.provider_event_id from public.payment_events ev
     where ev.codi_qr_id = p_codi_qr_id and ev.outcome = 'unmatched'
     order by ev.received_at, ev.provider_event_id
  loop
    perform public.apply_codi_event(r.provider_event_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- -----------------------------------------------------------------------------
-- 7. RLS y permisos
-- -----------------------------------------------------------------------------
alter table public.payments       enable row level security;
alter table public.payment_events enable row level security;

-- Ningún rol público ni de usuario accede a las tablas de ventas y pagos.
-- REVOKE ALL incluye TRUNCATE, REFERENCES, TRIGGER y (PG17+) MAINTAIN.
revoke all on public.sales, public.sale_items, public.payments, public.payment_events
  from public, anon, authenticated;

-- service_role conserva sus privilegios de tabla (los usa el backend), pero sin TRUNCATE:
-- los triggers forbid_delete son por fila y TRUNCATE los saltaría. Con REFERENCES/TRIGGER
-- tampoco puede crear dependencias ni triggers sobre estas tablas.
revoke truncate, references, trigger on public.sales, public.sale_items, public.payments, public.payment_events
  from service_role;
do $$ begin
  if has_table_privilege('service_role', 'public.payments', 'MAINTAIN') then
    execute 'revoke maintain on public.sales, public.sale_items, public.payments, public.payment_events from service_role';
  end if;
exception when others then null;  -- MAINTAIN no existe antes de PG17
end $$;

-- Funciones: nadie excepto service_role. Supabase concede EXECUTE a PUBLIC por defecto.
-- Se listan explícitamente para no tocar funciones de extensiones en el esquema public.
revoke execute on function public.create_sale(jsonb, jsonb, bigint)                                   from public, anon, authenticated;
revoke execute on function public.reserve_payment(uuid, integer)                                       from public, anon, authenticated;
revoke execute on function public.finish_payment(uuid, text, text, text)                               from public, anon, authenticated;
revoke execute on function public.fail_payment(uuid, text, text)                                       from public, anon, authenticated;
revoke execute on function public.mark_stale_creating_payments(interval)                               from public, anon, authenticated;
revoke execute on function public.expire_stale_payments(uuid)                                          from public, anon, authenticated;
revoke execute on function public.process_codi_webhook(text, text, text, bigint, timestamptz, jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.resolve_uncertain_payment(uuid, jsonb)                               from public, anon, authenticated;
revoke execute on function public.apply_codi_event(text)                                               from public, anon, authenticated;
revoke execute on function public.reapply_unmatched_events(text)                                       from public, anon, authenticated;
revoke execute on function public.set_updated_at()                                                    from public, anon, authenticated;
revoke execute on function public.forbid_sales_money_change()                                          from public, anon, authenticated;
revoke execute on function public.forbid_payment_money_change()                                        from public, anon, authenticated;
revoke execute on function public.forbid_delete()                                                      from public, anon, authenticated;

grant execute on function public.create_sale(jsonb, jsonb, bigint)                                   to service_role;
grant execute on function public.reserve_payment(uuid, integer)                                       to service_role;
grant execute on function public.finish_payment(uuid, text, text, text)                               to service_role;
grant execute on function public.fail_payment(uuid, text, text)                                       to service_role;
grant execute on function public.mark_stale_creating_payments(interval)                               to service_role;
grant execute on function public.expire_stale_payments(uuid)                                          to service_role;
grant execute on function public.process_codi_webhook(text, text, text, bigint, timestamptz, jsonb, boolean) to service_role;
grant execute on function public.resolve_uncertain_payment(uuid, jsonb)                               to service_role;

-- Funciones internas y de trigger: sin acceso para service_role.
revoke execute on function public.apply_codi_event(text)        from service_role;
revoke execute on function public.reapply_unmatched_events(text) from service_role;
revoke execute on function public.set_updated_at()              from service_role;
revoke execute on function public.forbid_sales_money_change()   from service_role;
revoke execute on function public.forbid_payment_money_change() from service_role;
revoke execute on function public.forbid_delete()               from service_role;

commit;

-- =============================================================================
-- AÚN PENDIENTE DE APROBACIÓN DEL EQUIPO:
--  a) Retirar definitivamente sales.payment_reference (hoy se conserva, informativo).
--  b) Contrato externo en snake_case: confirmar con Verónica antes de fijar docs/api-contract.md.
--  c) MAX_SALE_TOTAL_CENTS = 100000 ($1,000 MXN) es PROVISIONAL: verificar los límites de pey.
--     El límite técnico de la base (2^53-1 centavos) solo evita desbordes, no es un límite de negocio.
--  d) Permisos de products: esta migración NO los cambia. Decidir con Martín
--     si anon/authenticated deben quedar sin acceso también a products.
--  e) Retención de payment_events.payload y política de limpieza.
-- =============================================================================
