-- Restablece el modelo mixto: fichas gratuitas moderadas + promociones de pago.
-- Ejecutar después del estado actual de producción: 20261127095730,
-- 20261127214532, 20261127221906 y 20261127223521.
-- No modifica perfiles, reportes ni datos de CAJUMAV.

alter table public.cerca_listings
  drop constraint if exists cerca_listings_plan_check,
  drop constraint if exists cerca_plan_price_match,
  drop constraint if exists cerca_published_payment_valid,
  drop constraint if exists cerca_published_requires_verified_payment;

alter table public.cerca_listings
  add constraint cerca_listings_plan_check check (plan in ('directory_free','admin','basic','standard','featured')),
  add constraint cerca_plan_price_match check (
    (plan='directory_free' and price_cents=0 and payment_status='not_required' and created_by_admin=false)
    or (plan='admin' and price_cents=0 and payment_status='verified' and created_by_admin=true)
    or (plan='basic' and price_cents=400)
    or (plan='standard' and price_cents=600)
    or (plan='featured' and price_cents=900)
  ),
  add constraint cerca_published_payment_valid check (
    publication_status<>'published' or (starts_at is not null and (
      (plan='directory_free' and payment_status='not_required' and expires_at is null)
      or (plan='admin' and payment_status='verified' and expires_at is not null and expires_at>starts_at)
      or (plan in ('basic','standard','featured') and payment_status='verified' and expires_at is not null and expires_at>starts_at)
    ))
  );

drop policy if exists cerca_anon_reads_published on public.cerca_listings;
drop policy if exists cerca_authenticated_reads_allowed on public.cerca_listings;
drop policy if exists cerca_owner_creates_pending on public.cerca_listings;
drop policy if exists cerca_admin_inserts_listings on public.cerca_listings;

create policy cerca_anon_reads_published on public.cerca_listings for select to anon using (
  publication_status='published' and (
    (plan='directory_free' and payment_status='not_required' and expires_at is null)
    or (payment_status='verified' and starts_at<=now() and expires_at>now())
  )
);
create policy cerca_authenticated_reads_allowed on public.cerca_listings for select to authenticated using (
  (publication_status='published' and (
    (plan='directory_free' and payment_status='not_required' and expires_at is null)
    or (payment_status='verified' and starts_at<=now() and expires_at>now())
  ))
  or (owner_id=(select auth.uid()) and (select cerca_private.has_current_consent()))
  or ((select cerca_private.is_admin()) and (select cerca_private.has_current_consent()))
);
create policy cerca_owner_creates_pending on public.cerca_listings for insert to authenticated with check (
  (select cerca_private.has_current_consent()) and owner_id=(select auth.uid())
  and publication_status='pending' and starts_at is null and expires_at is null
  and (
    (plan='directory_free' and price_cents=0 and payment_status='not_required' and created_by_admin=false)
    or (plan in ('basic','standard','featured') and payment_status='pending' and created_by_admin=false)
  )
);
create policy cerca_admin_inserts_listings on public.cerca_listings for insert to authenticated with check (
  (select cerca_private.is_admin()) and (select cerca_private.has_current_consent())
  and owner_id=(select auth.uid()) and created_by_admin=true and plan='admin' and price_cents=0
  and payment_status='verified' and publication_status='published' and starts_at is not null and expires_at>starts_at
);

revoke select on public.cerca_listings from anon;
grant select (id,title,category,locality,description,contact_phone,plan,starts_at,expires_at,latitude,longitude,address,photo_url,opening_hours,is_featured,created_by_admin) on public.cerca_listings to anon;
grant select (id,title,category,locality,description,contact_phone,plan,starts_at,expires_at,latitude,longitude,address,photo_url,opening_hours,is_featured,created_by_admin) on public.cerca_listings to authenticated;

create or replace function public.cerca_submit_listing(p_listing jsonb,p_method text default null,p_reference_note text default '')
returns uuid language plpgsql security invoker set search_path=''
as $$
declare v_id uuid; v_plan text; v_price integer; v_payment_status text; v_lat double precision; v_lon double precision;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if not cerca_private.has_current_consent() then raise exception 'legal_consent_required'; end if;
  v_plan:=p_listing->>'plan';
  v_price:=case v_plan when 'directory_free' then 0 when 'basic' then 400 when 'standard' then 600 when 'featured' then 900 else null end;
  if v_price is null then raise exception 'invalid_plan'; end if;
  if v_plan='directory_free' then
    if coalesce(p_method,'') not in ('','none') then raise exception 'free_listing_has_no_payment'; end if;
    v_payment_status:='not_required';
  else
    if p_method is null or p_method not in ('bizum','cash') then raise exception 'invalid_payment_method'; end if;
    v_payment_status:='pending';
  end if;
  v_lat:=nullif(p_listing->>'latitude','')::double precision;v_lon:=nullif(p_listing->>'longitude','')::double precision;
  if (v_lat is null)<>(v_lon is null) then raise exception 'latitude_and_longitude_must_be_provided_together'; end if;
  if v_lat is not null and (v_lat < -90 or v_lat > 90 or v_lon < -180 or v_lon > 180) then raise exception 'invalid_coordinates'; end if;
  insert into public.cerca_listings(owner_id,listing_type,title,category,locality,description,contact_phone,plan,price_cents,payment_status,publication_status,latitude,longitude)
  values(auth.uid(),case when v_plan='featured' then 'ad' else 'business' end,btrim(p_listing->>'title'),p_listing->>'category',btrim(p_listing->>'locality'),p_listing->>'description',btrim(p_listing->>'contact_phone'),v_plan,v_price,v_payment_status,'pending',v_lat,v_lon)
  returning id into v_id;
  if v_plan<>'directory_free' then
    insert into public.cerca_payment_reports(listing_id,user_id,method,reference_note) values(v_id,auth.uid(),p_method,coalesce(p_reference_note,''));
  end if;
  return v_id;
end;
$$;
revoke all on function public.cerca_submit_listing(jsonb,text,text) from public,anon;
grant execute on function public.cerca_submit_listing(jsonb,text,text) to authenticated;

create or replace function public.cerca_admin_review_listing(p_listing_id uuid,p_approve boolean)
returns void language plpgsql security invoker set search_path=''
as $$
declare v_plan text;v_payment_status text;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if not cerca_private.has_current_consent() or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  select l.plan,l.payment_status into v_plan,v_payment_status from public.cerca_listings l where l.id=p_listing_id for update;
  if not found then raise exception 'listing_not_found'; end if;
  if v_payment_status not in ('pending','not_required') then raise exception 'listing_not_pending'; end if;
  if v_plan<>'directory_free' and not exists(select 1 from public.cerca_payment_reports pr where pr.listing_id=p_listing_id and pr.status='pending') then raise exception 'payment_report_not_pending'; end if;
  if p_approve then
    if v_plan<>'directory_free' then
      update public.cerca_payment_reports set status='verified',reviewed_by=auth.uid(),reviewed_at=now() where listing_id=p_listing_id and status='pending';
    end if;
    update public.cerca_listings set payment_status=case when v_plan='directory_free' then 'not_required' else 'verified' end,
      publication_status='published',starts_at=now(),
      expires_at=case when v_plan='directory_free' then null else now()+case when v_plan='basic' then interval '7 days' else interval '30 days' end end,
      updated_at=now() where id=p_listing_id;
  else
    if v_plan<>'directory_free' then
      update public.cerca_payment_reports set status='rejected',reviewed_by=auth.uid(),reviewed_at=now() where listing_id=p_listing_id and status='pending';
    end if;
    update public.cerca_listings set payment_status=case when v_plan='directory_free' then 'not_required' else 'rejected' end,publication_status='rejected',updated_at=now() where id=p_listing_id;
  end if;
end;
$$;
revoke all on function public.cerca_admin_review_listing(uuid,boolean) from public,anon;
grant execute on function public.cerca_admin_review_listing(uuid,boolean) to authenticated;

create or replace function public.cerca_admin_set_listing_status(p_listing_id uuid,p_status text)
returns void language plpgsql security invoker set search_path=''
as $$
declare v_created boolean;v_plan text;v_exp timestamptz;
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  if p_status not in ('published','blocked') then raise exception 'invalid_status'; end if;
  select created_by_admin,plan,expires_at into v_created,v_plan,v_exp from public.cerca_listings where id=p_listing_id for update;
  if not found then raise exception 'listing_not_found'; end if;
  update public.cerca_listings set publication_status=p_status,
    payment_status=case when p_status='published' and v_plan='directory_free' then 'not_required' else payment_status end,
    starts_at=case when p_status='published' and (starts_at is null or (v_plan<>'directory_free' and v_exp<=now())) then now() else starts_at end,
    expires_at=case when p_status='published' and v_plan='directory_free' then null
      when p_status='published' and (v_exp is null or v_exp<=now()) then now()+case when v_created then interval '365 days' else interval '30 days' end
      else expires_at end,
    updated_at=now() where id=p_listing_id;
end;
$$;
revoke all on function public.cerca_admin_set_listing_status(uuid,text) from public,anon;
grant execute on function public.cerca_admin_set_listing_status(uuid,text) to authenticated;

create or replace function public.cerca_admin_dashboard_stats()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  return jsonb_build_object(
    'active_listings',(select count(*) from public.cerca_listings where publication_status='published' and starts_at<=now() and (
      (plan='directory_free' and payment_status='not_required' and expires_at is null)
      or (payment_status='verified' and expires_at>now())
    )),
    'pending_listings',(select count(*) from public.cerca_listings where publication_status='pending'),
    'registered_users',(select count(*) from auth.users),
    'total_listings',(select count(*) from public.cerca_listings)
  );
end;
$$;
revoke all on function public.cerca_admin_dashboard_stats() from public,anon;
grant execute on function public.cerca_admin_dashboard_stats() to authenticated;


-- Gestor total: suspensión específica de cuentas dentro de Cerca de Ti.
create table if not exists cerca_private.user_blocks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  blocked_by uuid not null references auth.users(id),
  reason text not null default '',
  blocked_at timestamptz not null default now()
);
alter table cerca_private.user_blocks enable row level security;
revoke all on table cerca_private.user_blocks from public, anon, authenticated;

create or replace function cerca_private.has_current_consent()
returns boolean language sql stable security definer set search_path=''
as $$
  select exists (
    select 1 from public.cerca_user_consents c
    where c.user_id=(select auth.uid())
      and c.terms_version='2026-11-26-v1'
      and c.privacy_version='2026-11-26-v1'
  ) and not exists (
    select 1 from cerca_private.user_blocks b where b.user_id=(select auth.uid())
  );
$$;
revoke all on function cerca_private.has_current_consent() from public,anon;
grant execute on function cerca_private.has_current_consent() to authenticated;

create or replace function public.cerca_admin_list_users(p_search text default '',p_limit integer default 50,p_offset integer default 0)
returns table(user_id uuid,email text,display_name text,created_at timestamptz,last_sign_in_at timestamptz,is_blocked boolean,blocked_reason text,blocked_at timestamptz)
language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  return query
  select u.id,u.email,
    coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.raw_user_meta_data->>'name',''),nullif(u.raw_user_meta_data->>'display_name',''),'Usuario')::text,
    u.created_at,u.last_sign_in_at,(b.user_id is not null),b.reason,b.blocked_at
  from auth.users u left join cerca_private.user_blocks b on b.user_id=u.id
  where coalesce(p_search,'')='' or coalesce(u.email,'') ilike '%'||left(p_search,100)||'%'
     or coalesce(u.raw_user_meta_data->>'full_name','') ilike '%'||left(p_search,100)||'%'
     or coalesce(u.raw_user_meta_data->>'name','') ilike '%'||left(p_search,100)||'%'
  order by u.created_at desc limit greatest(1,least(coalesce(p_limit,50),100)) offset greatest(coalesce(p_offset,0),0);
end;
$$;
revoke all on function public.cerca_admin_list_users(text,integer,integer) from public,anon;
grant execute on function public.cerca_admin_list_users(text,integer,integer) to authenticated;

create or replace function public.cerca_admin_set_user_block(p_user_id uuid,p_blocked boolean,p_reason text default '')
returns void language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  if p_user_id is null or p_user_id=auth.uid() then raise exception 'cannot_block_self'; end if;
  if exists(select 1 from public.cerca_admins a where a.user_id=p_user_id and a.active=true) then raise exception 'cannot_block_administrator'; end if;
  if not exists(select 1 from auth.users u where u.id=p_user_id) then raise exception 'user_not_found'; end if;
  if p_blocked then
    insert into cerca_private.user_blocks(user_id,blocked_by,reason) values(p_user_id,auth.uid(),left(btrim(coalesce(p_reason,'')),500))
    on conflict(user_id) do update set blocked_by=excluded.blocked_by,reason=excluded.reason,blocked_at=now();
  else
    delete from cerca_private.user_blocks where user_id=p_user_id;
  end if;
end;
$$;
revoke all on function public.cerca_admin_set_user_block(uuid,boolean,text) from public,anon;
grant execute on function public.cerca_admin_set_user_block(uuid,boolean,text) to authenticated;

create or replace function public.cerca_is_user_blocked()
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from cerca_private.user_blocks b where b.user_id=(select auth.uid())); $$;
revoke all on function public.cerca_is_user_blocked() from public,anon;
grant execute on function public.cerca_is_user_blocked() to authenticated;
