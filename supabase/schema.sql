-- FutureShield — Supabase PostgreSQL schema (core domains)
-- Run in Supabase SQL Editor: Dashboard → SQL → New query → Run
-- Domains: closed_sales, commission_rules, expenses, expense_heads, contest_settings

create extension if not exists "pgcrypto";

-- ── Helpers ──────────────────────────────────────────────────────────
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ── closed_sales ─────────────────────────────────────────────────────
create table if not exists public.closed_sales (
  id text primary key default encode(gen_random_bytes(12), 'hex'),
  data jsonb not null default '{}'::jsonb,
  approval_status text,
  manager_id text,
  advisor_id text,
  product_category text,
  premium_amount numeric,
  sale_date timestamptz,
  submitted_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_closed_sales_approval on public.closed_sales (approval_status);
create index if not exists idx_closed_sales_manager on public.closed_sales (manager_id);
create index if not exists idx_closed_sales_advisor on public.closed_sales (advisor_id);
create index if not exists idx_closed_sales_product on public.closed_sales (product_category);
create index if not exists idx_closed_sales_submitted on public.closed_sales (submitted_at desc);

drop trigger if exists trg_closed_sales_updated on public.closed_sales;
create trigger trg_closed_sales_updated
  before update on public.closed_sales
  for each row execute function public.set_updated_at();

-- ── commission_rules ─────────────────────────────────────────────────
create table if not exists public.commission_rules (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  product_category text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_commission_rules_product on public.commission_rules (product_category);

drop trigger if exists trg_commission_rules_updated on public.commission_rules;
create trigger trg_commission_rules_updated
  before update on public.commission_rules
  for each row execute function public.set_updated_at();

-- ── expense_heads ────────────────────────────────────────────────────
create table if not exists public.expense_heads (
  id text primary key default encode(gen_random_bytes(12), 'hex'),
  data jsonb not null default '{}'::jsonb,
  name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_expense_heads_updated on public.expense_heads;
create trigger trg_expense_heads_updated
  before update on public.expense_heads
  for each row execute function public.set_updated_at();

-- ── expenses ─────────────────────────────────────────────────────────
create table if not exists public.expenses (
  id text primary key default encode(gen_random_bytes(12), 'hex'),
  data jsonb not null default '{}'::jsonb,
  head_id text,
  amount numeric,
  approval_status text,
  payment_status text,
  month_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_expenses_approval on public.expenses (approval_status);
create index if not exists idx_expenses_payment on public.expenses (payment_status);
create index if not exists idx_expenses_month on public.expenses (month_key);
create index if not exists idx_expenses_created on public.expenses (created_at desc);

drop trigger if exists trg_expenses_updated on public.expenses;
create trigger trg_expenses_updated
  before update on public.expenses
  for each row execute function public.set_updated_at();

-- ── contest_settings ─────────────────────────────────────────────────
create table if not exists public.contest_settings (
  id text primary key default encode(gen_random_bytes(12), 'hex'),
  data jsonb not null default '{}'::jsonb,
  title text,
  is_active boolean default false,
  criteria_type text,
  start_date timestamptz,
  end_date timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_contest_settings_active on public.contest_settings (is_active);

drop trigger if exists trg_contest_settings_updated on public.contest_settings;
create trigger trg_contest_settings_updated
  before update on public.contest_settings
  for each row execute function public.set_updated_at();

-- ── Realtime (optional — enable in Dashboard → Database → Replication) ─
-- alter publication supabase_realtime add table public.closed_sales;
-- alter publication supabase_realtime add table public.commission_rules;
-- alter publication supabase_realtime add table public.expenses;
-- alter publication supabase_realtime add table public.expense_heads;
-- alter publication supabase_realtime add table public.contest_settings;

-- ── RLS (start open for migration; tighten with auth later) ──────────
alter table public.closed_sales enable row level security;
alter table public.commission_rules enable row level security;
alter table public.expense_heads enable row level security;
alter table public.expenses enable row level security;
alter table public.contest_settings enable row level security;

drop policy if exists "anon_all_closed_sales" on public.closed_sales;
create policy "anon_all_closed_sales" on public.closed_sales
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "anon_all_commission_rules" on public.commission_rules;
create policy "anon_all_commission_rules" on public.commission_rules
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "anon_all_expense_heads" on public.expense_heads;
create policy "anon_all_expense_heads" on public.expense_heads
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "anon_all_expenses" on public.expenses;
create policy "anon_all_expenses" on public.expenses
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "anon_all_contest_settings" on public.contest_settings;
create policy "anon_all_contest_settings" on public.contest_settings
  for all to anon, authenticated using (true) with check (true);
