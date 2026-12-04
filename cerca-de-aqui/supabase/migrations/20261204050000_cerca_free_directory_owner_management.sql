-- Free-only business directory and owner self-service.
-- This migration is additive to access rules: it preserves every table and every row.

drop policy if exists cerca_owner_creates_pending on public.cerca_listings;
create policy cerca_owner_creates_pending
on public.cerca_listings
for insert
to authenticated
with check (
  (select cerca_private.has_current_consent())
  and owner_id = (select auth.uid())
  and created_by_admin = false
  and plan = 'directory_free'
  and price_cents = 0
  and payment_status = 'not_required'
  and publication_status = 'pending'
  and starts_at is null
  and expires_at is null
);

drop policy if exists cerca_anon_reads_published on public.cerca_listings;
create policy cerca_anon_reads_published
on public.cerca_listings
for select
to anon
using (
  publication_status = 'published'
  and plan = 'directory_free'
  and payment_status = 'not_required'
  and expires_at is null
);

drop policy if exists cerca_authenticated_reads_allowed on public.cerca_listings;
create policy cerca_authenticated_reads_allowed
on public.cerca_listings
for select
to authenticated
using (
  (
    publication_status = 'published'
    and plan = 'directory_free'
    and payment_status = 'not_required'
    and expires_at is null
  )
  or (
    owner_id = (select auth.uid())
    and (select cerca_private.has_current_consent())
  )
  or (
    (select cerca_private.is_admin())
    and (select cerca_private.has_current_consent())
  )
);

drop policy if exists cerca_owner_updates_own_listings on public.cerca_listings;
create policy cerca_owner_updates_own_listings
on public.cerca_listings
for update
to authenticated
using (
  owner_id = (select auth.uid())
  and created_by_admin = false
  and (select cerca_private.has_current_consent())
)
with check (
  owner_id = (select auth.uid())
  and created_by_admin = false
  and (select cerca_private.has_current_consent())
  and plan = 'directory_free'
  and price_cents = 0
  and payment_status = 'not_required'
  and publication_status = 'pending'
  and starts_at is null
  and expires_at is null
);

drop policy if exists cerca_owner_deletes_own_listings on public.cerca_listings;
create policy cerca_owner_deletes_own_listings
on public.cerca_listings
for delete
to authenticated
using (
  owner_id = (select auth.uid())
  and created_by_admin = false
  and (select cerca_private.has_current_consent())
);

-- Legacy payment tables remain in place, untouched, but are no longer part of the client API.
revoke all on table public.cerca_payment_reports from anon, authenticated;
revoke all on table public.cerca_subscriptions from anon, authenticated;
revoke all on table public.cerca_paypal_catalog from anon, authenticated;
revoke all on table public.cerca_paypal_products from anon, authenticated;
