-- Remove paid plan states from active listing constraints while preserving legacy tables.
-- The admin plan is an internal free marker for entries created by the project owner.

alter table public.cerca_listings drop constraint if exists cerca_plan_price_match;
alter table public.cerca_listings drop constraint if exists cerca_published_payment_valid;
-- Normalize the existing owner-created directory entry to the free, non-expiring state.
update public.cerca_listings
set payment_status = 'not_required',
    starts_at = null,
    expires_at = null,
    is_featured = false,
    updated_at = now()
where plan = 'admin'
  and created_by_admin = true
  and price_cents = 0;

alter table public.cerca_listings add constraint cerca_plan_price_match check (
  (plan = 'directory_free' and price_cents = 0 and payment_status = 'not_required' and created_by_admin = false)
  or
  (plan = 'admin' and price_cents = 0 and payment_status = 'not_required' and created_by_admin = true)
);

alter table public.cerca_listings add constraint cerca_published_payment_valid check (
  publication_status <> 'published'
  or (
    price_cents = 0
    and payment_status = 'not_required'
    and starts_at is null
    and expires_at is null
    and (
      (plan = 'directory_free' and created_by_admin = false)
      or (plan = 'admin' and created_by_admin = true)
    )
  )
);

drop policy if exists cerca_admin_inserts_listings on public.cerca_listings;
create policy cerca_admin_inserts_listings
on public.cerca_listings
for insert
to authenticated
with check (
  (select cerca_private.is_admin())
  and (select cerca_private.has_current_consent())
  and owner_id = (select auth.uid())
  and created_by_admin = true
  and plan = 'admin'
  and price_cents = 0
  and payment_status = 'not_required'
  and publication_status = 'published'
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
  and price_cents = 0
  and payment_status = 'not_required'
  and expires_at is null
  and (
    (plan = 'directory_free' and created_by_admin = false)
    or (plan = 'admin' and created_by_admin = true)
  )
);

drop policy if exists cerca_authenticated_reads_allowed on public.cerca_listings;
create policy cerca_authenticated_reads_allowed
on public.cerca_listings
for select
to authenticated
using (
  (
    publication_status = 'published'
    and price_cents = 0
    and payment_status = 'not_required'
    and expires_at is null
    and (
      (plan = 'directory_free' and created_by_admin = false)
      or (plan = 'admin' and created_by_admin = true)
    )
  )
  or (owner_id = (select auth.uid()) and (select cerca_private.has_current_consent()))
  or ((select cerca_private.is_admin()) and (select cerca_private.has_current_consent()))
);

create or replace function public.cerca_admin_create_listing(p_listing jsonb)
returns uuid
language plpgsql
set search_path = ''
as $function$
declare
  v_id uuid;
  v_lat double precision;
  v_lon double precision;
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  if not cerca_private.has_current_consent() then raise exception 'legal_consent_required'; end if;
  v_lat := nullif(p_listing->>'latitude','')::double precision;
  v_lon := nullif(p_listing->>'longitude','')::double precision;
  if (v_lat is null) <> (v_lon is null) then raise exception 'latitude_and_longitude_must_be_provided_together'; end if;
  if v_lat is not null and (v_lat < -90 or v_lat > 90 or v_lon < -180 or v_lon > 180) then raise exception 'invalid_coordinates'; end if;

  insert into public.cerca_listings(
    owner_id,listing_type,title,category,locality,address,description,contact_phone,
    plan,price_cents,payment_status,publication_status,starts_at,expires_at,
    latitude,longitude,photo_url,opening_hours,is_featured,created_by_admin
  ) values (
    auth.uid(),'business',btrim(p_listing->>'title'),p_listing->>'category',
    btrim(p_listing->>'locality'),coalesce(p_listing->>'address',''),
    coalesce(nullif(btrim(p_listing->>'description'),''),'Negocio local de Cerca de Ti.'),
    btrim(p_listing->>'contact_phone'),'admin',0,'not_required','published',null,
    null,v_lat,v_lon,nullif(p_listing->>'photo_url',''),
    coalesce(p_listing->>'opening_hours',''),false,true
  ) returning id into v_id;
  return v_id;
end;
$function$;

create or replace function public.cerca_admin_set_listing_status(p_listing_id uuid, p_status text)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  v_plan text;
  v_payment_status text;
  v_price integer;
begin
  if auth.uid() is null or not cerca_private.is_admin() or not cerca_private.has_current_consent() then
    raise exception 'not_authorized';
  end if;
  if p_status not in ('published','blocked') then raise exception 'invalid_status'; end if;

  select plan,payment_status,price_cents
  into v_plan,v_payment_status,v_price
  from public.cerca_listings
  where id = p_listing_id
  for update;

  if not found then raise exception 'listing_not_found'; end if;
  if not (
    (v_plan = 'directory_free' and v_payment_status = 'not_required' and v_price = 0)
    or (v_plan = 'admin' and v_payment_status = 'not_required' and v_price = 0)
  ) then
    raise exception 'legacy_paid_listing_disabled';
  end if;

  update public.cerca_listings
  set publication_status = p_status,
      payment_status = 'not_required',
      starts_at = null,
      expires_at = null,
      updated_at = now()
  where id = p_listing_id;
end;
$function$;
