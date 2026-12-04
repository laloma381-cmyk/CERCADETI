-- Restore the complete Cerca owner/admin controls and enforce free-only moderation.
-- All existing rows are retained; the current admin-created free listing is normalized.

alter table public.cerca_listings add column if not exists rejection_reason text;

alter table public.cerca_admins
  add column if not exists is_owner boolean not null default false;

update public.cerca_admins
set is_owner = true
where user_id = (
  select a.user_id
  from public.cerca_admins a
  order by a.created_at asc
  limit 1
)
and not exists (select 1 from public.cerca_admins where is_owner = true);

create unique index if not exists cerca_admins_single_owner_idx
  on public.cerca_admins (is_owner)
  where is_owner = true;

create or replace function cerca_private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.cerca_admins a
    where a.user_id = (select auth.uid())
      and a.active = true
      and a.is_owner = true
  );
$function$;

create or replace function public.cerca_is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select cerca_private.is_owner();
$function$;

revoke all on function public.cerca_is_owner() from public, anon;
grant execute on function public.cerca_is_owner() to authenticated;

create or replace function public.cerca_admin_list_admins()
returns table(user_id uuid, email text, role text, active boolean)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not cerca_private.is_owner() or not cerca_private.has_current_consent() then
    raise exception 'not_authorized';
  end if;

  return query
  select a.user_id, u.email::text,
    case when a.is_owner then 'owner' else 'admin' end,
    a.active
  from public.cerca_admins a
  left join auth.users u on u.id = a.user_id
  order by a.is_owner desc, a.created_at asc;
end;
$function$;

revoke all on function public.cerca_admin_list_admins() from public, anon;
grant execute on function public.cerca_admin_list_admins() to authenticated;

create or replace function public.cerca_admin_manage_admins(p_email text, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid;
begin
  if auth.uid() is null or not cerca_private.is_owner() or not cerca_private.has_current_consent() then
    raise exception 'not_authorized';
  end if;
  if nullif(btrim(p_email), '') is null then raise exception 'email_required'; end if;

  select u.id into v_user_id
  from auth.users u
  where lower(u.email) = lower(btrim(p_email))
  limit 1;

  if v_user_id is null then raise exception 'admin_user_must_register_first'; end if;

  insert into public.cerca_admins(user_id, active, is_owner)
  values (v_user_id, coalesce(p_active, true), false)
  on conflict (user_id) do update
    set active = excluded.active
    where public.cerca_admins.is_owner = false;

  if not found then raise exception 'owner_cannot_be_modified'; end if;
end;
$function$;

create or replace function public.cerca_admin_manage_admins(p_user_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not cerca_private.is_owner() or not cerca_private.has_current_consent() then
    raise exception 'not_authorized';
  end if;

  update public.cerca_admins
  set active = coalesce(p_active, false)
  where user_id = p_user_id
    and is_owner = false;

  if not found then raise exception 'admin_not_found_or_owner'; end if;
end;
$function$;

revoke all on function public.cerca_admin_manage_admins(text, boolean) from public, anon;
revoke all on function public.cerca_admin_manage_admins(uuid, boolean) from public, anon;
grant execute on function public.cerca_admin_manage_admins(text, boolean) to authenticated;
grant execute on function public.cerca_admin_manage_admins(uuid, boolean) to authenticated;

create table if not exists public.cerca_moderation_history (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid,
  listing_title text not null default '',
  action text not null,
  actor_id uuid,
  actor_email text,
  reason text,
  created_at timestamptz not null default now()
);
alter table public.cerca_moderation_history enable row level security;
revoke all on table public.cerca_moderation_history from anon, authenticated;

create or replace function public.cerca_record_moderation_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
  v_title text;
  v_action text;
  v_reason text;
  v_actor uuid := auth.uid();
  v_email text;
begin
  if tg_op = 'INSERT' then
    v_id := new.id;
    v_title := new.title;
    v_action := 'created';
    v_reason := null;
  elsif tg_op = 'DELETE' then
    v_id := old.id;
    v_title := old.title;
    v_action := 'deleted';
    v_reason := old.rejection_reason;
  else
    if new.publication_status is not distinct from old.publication_status
       and new.rejection_reason is not distinct from old.rejection_reason then
      return new;
    end if;
    v_id := new.id;
    v_title := new.title;
    v_action := 'status_' || new.publication_status;
    v_reason := new.rejection_reason;
  end if;

  if v_actor is not null then
    select u.email::text into v_email from auth.users u where u.id = v_actor;
  end if;

  insert into public.cerca_moderation_history(listing_id, listing_title, action, actor_id, actor_email, reason)
  values (v_id, coalesce(v_title,''), v_action, v_actor, coalesce(v_email,'Sistema'), v_reason);

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

drop trigger if exists cerca_listings_history_insert on public.cerca_listings;
create trigger cerca_listings_history_insert
after insert on public.cerca_listings
for each row execute function public.cerca_record_moderation_history();

drop trigger if exists cerca_listings_history_update on public.cerca_listings;
create trigger cerca_listings_history_update
after update of publication_status, rejection_reason on public.cerca_listings
for each row execute function public.cerca_record_moderation_history();

drop trigger if exists cerca_listings_history_delete on public.cerca_listings;
create trigger cerca_listings_history_delete
after delete on public.cerca_listings
for each row execute function public.cerca_record_moderation_history();

create or replace function public.cerca_admin_moderation_history(p_limit integer default 60)
returns table(listing_title text, action text, actor_email text, created_at timestamptz, reason text)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not cerca_private.is_admin() or not cerca_private.has_current_consent() then
    raise exception 'not_authorized';
  end if;

  return query
  select h.listing_title, h.action, h.actor_email, h.created_at, h.reason
  from public.cerca_moderation_history h
  order by h.created_at desc
  limit least(greatest(coalesce(p_limit,60),1),200);
end;
$function$;

revoke all on function public.cerca_admin_moderation_history(integer) from public, anon;
grant execute on function public.cerca_admin_moderation_history(integer) to authenticated;

create or replace function public.cerca_export_own_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_user jsonb;
  v_listings jsonb;
  v_consents jsonb;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;

  select jsonb_build_object(
    'id', u.id,
    'email', u.email,
    'created_at', u.created_at,
    'last_sign_in_at', u.last_sign_in_at
  ) into v_user
  from auth.users u
  where u.id = v_user_id;

  select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at desc), '[]'::jsonb)
  into v_listings
  from public.cerca_listings l
  where l.owner_id = v_user_id;

  select coalesce(jsonb_agg(to_jsonb(c) order by c.accepted_at desc), '[]'::jsonb)
  into v_consents
  from public.cerca_user_consents c
  where c.user_id = v_user_id;

  return jsonb_build_object(
    'exported_at', now(),
    'user', coalesce(v_user,'{}'::jsonb),
    'listings', coalesce(v_listings,'[]'::jsonb),
    'consents', coalesce(v_consents,'[]'::jsonb)
  );
end;
$function$;

revoke all on function public.cerca_export_own_data() from public, anon;
grant execute on function public.cerca_export_own_data() to authenticated;

create or replace function public.cerca_delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if exists (
    select 1 from public.cerca_admins
    where user_id = v_user_id and is_owner = true and active = true
  ) then
    raise exception 'owner_account_transfer_required';
  end if;

  delete from storage.objects
  where bucket_id = 'cerca-business-photos'
    and (owner_id = v_user_id::text or (storage.foldername(name))[1] = v_user_id::text);

  delete from public.cerca_listings where owner_id = v_user_id;
  delete from public.cerca_user_consents where user_id = v_user_id;
  delete from public.cerca_admins where user_id = v_user_id and is_owner = false;
  delete from auth.users where id = v_user_id;
end;
$function$;

revoke all on function public.cerca_delete_own_account() from public, anon;
grant execute on function public.cerca_delete_own_account() to authenticated;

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
  and payment_status = 'verified'
  and publication_status = 'published'
  and starts_at is not null
  and expires_at is null
);

drop policy if exists cerca_anon_reads_published on public.cerca_listings;
create policy cerca_anon_reads_published
on public.cerca_listings
for select
to anon
using (
  publication_status = 'published'
  and (
    (plan = 'directory_free' and payment_status = 'not_required' and price_cents = 0 and created_by_admin = false)
    or (plan = 'admin' and payment_status = 'verified' and price_cents = 0 and created_by_admin = true)
  )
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
    and (
      (plan = 'directory_free' and payment_status = 'not_required' and price_cents = 0 and created_by_admin = false)
      or (plan = 'admin' and payment_status = 'verified' and price_cents = 0 and created_by_admin = true)
    )
    and expires_at is null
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
    btrim(p_listing->>'contact_phone'),'admin',0,'verified','published',now(),
    null,v_lat,v_lon,nullif(p_listing->>'photo_url',''),
    coalesce(p_listing->>'opening_hours',''),false,true
  ) returning id into v_id;
  return v_id;
end;
$function$;

create or replace function public.cerca_admin_review_listing(p_listing_id uuid, p_approve boolean)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  v_plan text;
  v_payment_status text;
  v_price integer;
begin
  if auth.uid() is null or not cerca_private.has_current_consent() or not cerca_private.is_admin() then
    raise exception 'not_authorized';
  end if;

  select l.plan,l.payment_status,l.price_cents
  into v_plan,v_payment_status,v_price
  from public.cerca_listings l
  where l.id = p_listing_id
  for update;

  if not found then raise exception 'listing_not_found'; end if;
  if v_plan <> 'directory_free' or v_payment_status <> 'not_required' or v_price <> 0 then
    raise exception 'legacy_paid_listing_disabled';
  end if;

  update public.cerca_listings
  set publication_status = case when p_approve then 'published' else 'rejected' end,
      payment_status = 'not_required',
      starts_at = null,
      expires_at = null,
      updated_at = now()
  where id = p_listing_id;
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
    or (v_plan = 'admin' and v_payment_status = 'verified' and v_price = 0)
  ) then
    raise exception 'legacy_paid_listing_disabled';
  end if;

  update public.cerca_listings
  set publication_status = p_status,
      payment_status = case when v_plan = 'admin' then 'verified' else 'not_required' end,
      starts_at = case when p_status = 'published' and v_plan = 'admin' then now() else null end,
      expires_at = null,
      updated_at = now()
  where id = p_listing_id;
end;
$function$;

-- Admin-created records retain the legacy 'admin' plan marker; they remain free (price 0) and are included in public read policies.
