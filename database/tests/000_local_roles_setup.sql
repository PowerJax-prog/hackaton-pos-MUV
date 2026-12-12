-- =============================================================================
-- 000_local_roles_setup.sql  —  SOLO PARA UNA BASE LOCAL DE PRUEBAS
-- =============================================================================
-- Simula los roles y privilegios por defecto que Supabase crea en el esquema public,
-- para que las pruebas de permisos (anon, authenticated, service_role) sean realistas.
-- NO ejecutar en Supabase: allí estos roles y privilegios ya existen.
-- Ejecutar ANTES de 001_products_sales.sql en una base de datos vacía y local.
-- =============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $$;

grant usage on schema public to anon, authenticated, service_role;

-- Supabase concede privilegios amplios por defecto sobre objetos nuevos de public.
alter default privileges for role postgres in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
