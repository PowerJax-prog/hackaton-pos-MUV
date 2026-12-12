-- Esquema inicial POS. Dinero en centavos (integer). Revisar con Ulisses (ventas/pagos).
create extension if not exists pgcrypto;

create table if not exists products (
  id          uuid primary key default gen_random_uuid(),
  barcode     text not null unique check (length(barcode) between 1 and 64),
  name        text not null check (length(name) between 1 and 120),
  price_cents integer not null check (price_cents > 0),
  active      boolean not null default true,  -- desactivar en vez de borrar (conserva historial)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists sales (
  id                uuid primary key default gen_random_uuid(),
  folio             bigint generated always as identity unique,
  total_cents       bigint not null check (total_cents >= 0),
  status            text not null default 'pending' check (status in ('pending','paid')),
  payment_reference text unique,               -- numRef de pey; unicidad = idempotencia
  customer_name     text,
  customer_phone    text,
  customer_email    text,
  created_at        timestamptz not null default now(),
  paid_at           timestamptz
);

create table if not exists sale_items (
  id               uuid primary key default gen_random_uuid(),
  sale_id          uuid not null references sales(id) on delete cascade,
  product_id       uuid not null references products(id),
  product_name     text not null,              -- copia del nombre al vender (recibo)
  quantity         integer not null check (quantity > 0),
  unit_price_cents integer not null check (unit_price_cents > 0)
);

create index if not exists idx_sale_items_sale on sale_items(sale_id);
create index if not exists idx_sales_status on sales(status);

create or replace function set_updated_at() returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql;

drop trigger if exists trg_products_updated on products;
create trigger trg_products_updated before update on products
for each row execute function set_updated_at();

-- Solo el backend (service role, que ignora RLS) accede. Sin políticas = sin acceso público directo.
alter table products   enable row level security;
alter table sales      enable row level security;
alter table sale_items enable row level security;

-- Permisos para el backend (service role)
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
