-- =============================================================================
-- 002_post_check.sql  —  VERIFICACIÓN POSTERIOR A LA MIGRACIÓN (solo lectura)
-- =============================================================================
-- Ejecutar DESPUÉS de database/002_sales_payments.sql (en la base de pruebas y, con
-- aprobación, en Supabase). Solo SELECT. Cada fila debe decir OK; cualquier FALLA
-- detiene el proceso hasta entender la causa. No muestra secretos.
-- =============================================================================

with exposed(sig) as (values
  ('public.create_sale(jsonb,jsonb,bigint)'),
  ('public.reserve_payment(uuid,integer)'),
  ('public.finish_payment(uuid,text,text,text)'),
  ('public.fail_payment(uuid,text,text)'),
  ('public.mark_stale_creating_payments(interval)'),
  ('public.expire_stale_payments(uuid)'),
  ('public.process_codi_webhook(text,text,text,bigint,timestamptz,jsonb,boolean)'),
  ('public.resolve_uncertain_payment(uuid,jsonb)')
), internal(sig) as (values
  ('public.apply_codi_event(text)'),
  ('public.reapply_unmatched_events(text)'),
  ('public.set_updated_at()'),
  ('public.forbid_sales_money_change()'),
  ('public.forbid_payment_money_change()'),
  ('public.forbid_delete()')
), restricted(tbl) as (values
  ('public.sales'), ('public.sale_items'), ('public.payments'), ('public.payment_events')
), checks(name, ok) as (values
  ('existe payments',       to_regclass('public.payments') is not null),
  ('existe payment_events', to_regclass('public.payment_events') is not null),
  ('sales.status admite expired',
     exists (select 1 from pg_constraint where conrelid = 'public.sales'::regclass
              and conname = 'sales_status_check' and pg_get_constraintdef(oid) like '%expired%')),
  ('sales tiene expired_at, currency y updated_at',
     (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'sales'
         and column_name in ('expired_at', 'currency', 'updated_at')) = 3),
  ('sales.total_cents es bigint',
     (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'sales' and column_name = 'total_cents') = 'bigint'),
  ('sale_items.unit_price_cents y subtotal_cents son bigint',
     (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'sale_items'
         and column_name in ('unit_price_cents', 'subtotal_cents') and data_type = 'bigint') = 2),
  ('FK sale_items.sale_id es RESTRICT',
     exists (select 1 from pg_constraint where conrelid = 'public.sale_items'::regclass
              and contype = 'f' and confrelid = 'public.sales'::regclass and confdeltype = 'r')),
  ('no queda ninguna FK en CASCADE hacia sales',
     not exists (select 1 from pg_constraint where contype = 'f' and confdeltype = 'c'
                  and confrelid = 'public.sales'::regclass)),
  ('una línea por producto y venta',
     exists (select 1 from pg_constraint where conname = 'sale_items_one_line_per_product')),
  ('índice de un solo intento abierto por venta',
     exists (select 1 from pg_indexes where indexname = 'payments_one_open_per_sale')),
  ('folio limitado a 9999999',
     (select max_value from pg_sequences where schemaname = 'public' and sequencename = 'sales_folio_seq') = 9999999),
  ('RLS activo en las 5 tablas',
     (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
         and relname in ('products', 'sales', 'sale_items', 'payments', 'payment_events')
         and relrowsecurity) = 5),
  ('existen las 8 funciones expuestas',
     (select count(*) from exposed where to_regprocedure(sig) is not null) = 8),
  ('existen las 6 funciones internas',
     (select count(*) from internal where to_regprocedure(sig) is not null) = 6),
  ('las 14 funciones tienen search_path vacío',
     (select count(*) from pg_proc p
        where p.oid in (select to_regprocedure(sig) from exposed union all select to_regprocedure(sig) from internal)
          and p.proconfig @> array['search_path=""']) = 14),
  ('las 10 funciones de negocio son security definer (las de trigger no)',
     (select count(*) from pg_proc p
        where p.oid in (select to_regprocedure(sig) from exposed
                        union all select to_regprocedure('public.apply_codi_event(text)')
                        union all select to_regprocedure('public.reapply_unmatched_events(text)'))
          and p.prosecdef) = 10),
  ('PUBLIC no ejecuta ninguna función',
     not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  where p.oid in (select to_regprocedure(sig) from exposed union all select to_regprocedure(sig) from internal)
                    and a.grantee = 0 and a.privilege_type = 'EXECUTE')),
  ('anon no ejecuta ninguna función',
     not exists (select 1 from (select to_regprocedure(sig) o from exposed union all select to_regprocedure(sig) from internal) f
                  where has_function_privilege('anon', f.o, 'EXECUTE'))),
  ('authenticated no ejecuta ninguna función',
     not exists (select 1 from (select to_regprocedure(sig) o from exposed union all select to_regprocedure(sig) from internal) f
                  where has_function_privilege('authenticated', f.o, 'EXECUTE'))),
  ('service_role ejecuta las 8 expuestas',
     (select count(*) from exposed where has_function_privilege('service_role', to_regprocedure(sig), 'EXECUTE')) = 8),
  ('service_role NO ejecuta las 6 internas',
     (select count(*) from internal where has_function_privilege('service_role', to_regprocedure(sig), 'EXECUTE')) = 0),
  ('anon y authenticated sin privilegios en tablas de ventas y pagos',
     not exists (select 1 from restricted r, unnest(array['anon', 'authenticated']) rl,
                        unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) pv
                  where has_table_privilege(rl, r.tbl, pv))),
  ('existen los 8 triggers de 002',
     (select count(*) from pg_trigger where not tgisinternal and tgname in (
        'sales_set_updated_at', 'payments_set_updated_at', 'sales_money_immutable', 'payments_money_immutable',
        'sales_no_delete', 'sale_items_no_delete', 'payments_no_delete', 'payment_events_no_delete')) = 8)
)
select name, case when ok then 'OK' else 'FALLA' end as resultado
  from checks
 order by ok, name;

-- Informativo: filas por tabla (no es una verificación)
select 'products' as tabla, count(*) from public.products
union all select 'sales', count(*) from public.sales
union all select 'sale_items', count(*) from public.sale_items
union all select 'payments', count(*) from public.payments
union all select 'payment_events', count(*) from public.payment_events;
