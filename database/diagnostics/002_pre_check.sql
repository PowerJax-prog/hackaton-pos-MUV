-- =============================================================================
-- 002_pre_check.sql  —  DIAGNÓSTICO DE SOLO LECTURA
-- =============================================================================
-- Ejecutar en el SQL Editor de Supabase ANTES de database/002_sales_payments.sql.
-- Solo contiene SELECT. No crea, modifica ni borra nada. No muestra secretos.
-- Guardar el resultado y compararlo con lo que la migración espera (comentarios).
-- =============================================================================

-- 1. Tablas existentes en public y filas actuales (esperado: products, sales, sale_items; 0 filas)
select table_name,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text::int as row_count
  from information_schema.tables
 where table_schema = 'public' and table_type = 'BASE TABLE'
 order by table_name;

-- 2. ¿Existen ya payments / payment_events? (esperado: null = no existen)
select to_regclass('public.payments')       as payments,
       to_regclass('public.payment_events') as payment_events;

-- 3. Columnas de sales, sale_items y products: tipo, nulabilidad, default, identity.
--    Esperado: sales.folio con attidentity 'a' o 'd' (identity). Si es null o sin identity, DETENERSE.
select c.table_name, c.column_name, c.data_type, c.is_nullable, c.column_default, c.is_identity, c.identity_generation
  from information_schema.columns c
 where c.table_schema = 'public'
   and c.table_name in ('products', 'sales', 'sale_items')
 order by c.table_name, c.ordinal_position;

-- 4. Identidad real de sales.folio (attidentity: '' = sin identity; 'a' ALWAYS; 'd' BY DEFAULT)
select attname, attidentity
  from pg_attribute
 where attrelid = 'public.sales'::regclass and attname = 'folio';

-- 5. Secuencia de identity de folio y su último valor usado (esperado: last_value bajo, max 2147483647 por defecto)
select pg_get_serial_sequence('public.sales', 'folio') as folio_sequence;
select sequencename, data_type, start_value, min_value, max_value, increment_by, last_value
  from pg_sequences
 where schemaname = 'public';

-- 6. Restricciones CHECK actuales (nombres reales; la migración los busca por contenido)
select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
  from pg_constraint
 where contype = 'c' and conrelid in ('public.products'::regclass, 'public.sales'::regclass, 'public.sale_items'::regclass)
 order by 1, 2;

-- 7. Claves foráneas y regla de borrado (esperado: sale_items_sale_id_fkey con confdeltype 'c' = CASCADE)
select conrelid::regclass as table_name, conname, confrelid::regclass as references_table,
       case confdeltype when 'a' then 'NO ACTION' when 'r' then 'RESTRICT' when 'c' then 'CASCADE'
                        when 'n' then 'SET NULL' when 'd' then 'SET DEFAULT' end as on_delete
  from pg_constraint
 where contype = 'f' and conrelid in ('public.products'::regclass, 'public.sales'::regclass, 'public.sale_items'::regclass);

-- 8. Restricciones UNIQUE y PRIMARY KEY (nombres reales)
select conrelid::regclass as table_name, conname, contype, pg_get_constraintdef(oid) as definition
  from pg_constraint
 where contype in ('u', 'p') and conrelid in ('public.products'::regclass, 'public.sales'::regclass, 'public.sale_items'::regclass)
 order by 1, 2;

-- 9. Índices existentes (la migración usa "create index if not exists"; revisar duplicados)
select tablename, indexname, indexdef
  from pg_indexes
 where schemaname = 'public'
 order by tablename, indexname;

-- 10. Triggers existentes (esperado: trg_products_updated de 001; no debe haber sales_* ni payments_*)
select event_object_table as table_name, trigger_name, action_timing, event_manipulation, action_statement
  from information_schema.triggers
 where trigger_schema = 'public'
 order by 1, 2;

-- 11. Funciones existentes con los nombres que crea la migración (esperado: 0 filas)
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
 order by p.proname;

-- 12. RLS activo por tabla (esperado tras 001: true en products, sales, sale_items)
select relname, relrowsecurity, relforcerowsecurity
  from pg_class
 where relnamespace = 'public'::regnamespace and relkind = 'r'
 order by relname;

-- 13. Privilegios actuales sobre tablas para anon, authenticated y service_role
select table_name, grantee, string_agg(privilege_type, ', ' order by privilege_type) as privileges
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
 group by table_name, grantee
 order by table_name, grantee;

-- 14. Privilegios por defecto que Supabase aplica a objetos nuevos en public
select pg_get_userbyid(defaclrole) as owner_role, defaclobjtype, defaclacl
  from pg_default_acl
 order by 1, 2;

-- 15. Roles presentes (esperado: service_role, anon, authenticated)
select rolname from pg_roles where rolname in ('service_role', 'anon', 'authenticated') order by rolname;

-- 16. Extensiones instaladas (gen_random_uuid no necesita extensión en PostgreSQL 13+)
select extname, extversion from pg_extension order by extname;

-- 17. Versión de PostgreSQL (la migración asume 13 o superior)
select version();

-- 18. Folio máximo actual y muestra de sales (sin datos de cliente)
select count(*) as sales_count, max(folio) as max_folio, max(total_cents) as max_total_cents from public.sales;

-- 19. Productos inactivos o con precio fuera de rango (no debería haber ninguno en la demo)
select count(*) filter (where active) as active_count,
       count(*) filter (where not active) as inactive_count,
       max(price_cents) as max_price_cents
  from public.products;
