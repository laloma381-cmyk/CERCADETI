-- Convierte los periodos en suscripciones recurrentes cancelables desde PayPal.
alter table public.cerca_subscriptions
  add column if not exists paypal_subscription_id text,
  add column if not exists paypal_plan_id text,
  add column if not exists payer_id text;

alter table public.cerca_subscriptions alter column paypal_order_id drop not null;
alter table public.cerca_subscriptions alter column expires_at drop not null;
alter table public.cerca_subscriptions drop constraint if exists cerca_subscriptions_status_check;
alter table public.cerca_subscriptions add constraint cerca_subscriptions_status_check
  check (status in ('pending','active','suspended','cancelled','expired','refunded'));

create unique index if not exists cerca_subscriptions_paypal_subscription_uidx
  on public.cerca_subscriptions(paypal_subscription_id)
  where paypal_subscription_id is not null;

create table if not exists public.cerca_paypal_products (
  product_code text primary key check (product_code in ('business_profile','ad_free')),
  paypal_product_id text not null unique,
  created_at timestamptz not null default now()
);
alter table public.cerca_paypal_products enable row level security;
revoke all on public.cerca_paypal_products from anon, authenticated;

create table if not exists public.cerca_paypal_catalog (
  product_code text not null check (product_code in ('business_profile','ad_free')),
  period_months integer not null check (period_months in (1,3,6,12)),
  amount_eur numeric(8,2) not null check (amount_eur > 0),
  paypal_product_id text not null,
  paypal_plan_id text not null unique,
  created_at timestamptz not null default now(),
  primary key (product_code, period_months)
);
alter table public.cerca_paypal_catalog enable row level security;
revoke all on public.cerca_paypal_catalog from anon, authenticated;
