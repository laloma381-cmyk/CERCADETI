-- Cerca de Ti, para Ti: Supergestor, Campañas Directas, AdSense, Reclamaciones OSM, Analítica y RGPD.
-- Ejecutar en Supabase SQL Editor del proyecto cxdfejzmeqrjhzupdhdb.

-- 1. Rol de propietario en cerca_admins
alter table public.cerca_admins
  add column if not exists role text not null default 'admin'
  check (role in ('owner','admin'));

-- Promover al propietario principal si su cuenta existe en auth.users
insert into public.cerca_admins (user_id, active, role)
select u.id, true, 'owner'
from auth.users u
where lower(u.email) in ('cuentayoutube381@gmail.com', 'cercadetiapp2026@gmail.com')
on conflict (user_id) do update set active = true, role = 'owner';

create or replace function cerca_private.is_owner()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.cerca_admins a
    where a.user_id = (select auth.uid()) and a.active = true and a.role = 'owner'
  );
$$;
revoke all on function cerca_private.is_owner() from public, anon;
grant execute on function cerca_private.is_owner() to authenticated;

create or replace function public.cerca_is_owner()
returns boolean language sql stable security invoker set search_path = ''
as $$ select cerca_private.is_owner(); $$;
revoke all on function public.cerca_is_owner() from public, anon;
grant execute on function public.cerca_is_owner() to authenticated;

-- 2. Ampliar cerca_listings con origen OSM, motivo de rechazo y trazabilidad
alter table public.cerca_listings
  add column if not exists osm_id text,
  add column if not exists source text not null default 'own' check (source in ('own','osm_claim')),
  add column if not exists rejection_reason text not null default '',
  add column if not exists moderated_by uuid references auth.users(id),
  add column if not exists moderated_at timestamptz;

grant select (osm_id, source) on public.cerca_listings to anon, authenticated;

-- 3. Historial de moderación
create table if not exists public.cerca_moderation_history (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references public.cerca_listings(id) on delete set null,
  listing_title text not null,
  action text not null check (action in ('created','approved','rejected','paused','activated','deleted','edited')),
  actor_id uuid references auth.users(id),
  actor_email text not null default '',
  reason text not null default '',
  created_at timestamptz not null default now()
);
alter table public.cerca_moderation_history enable row level security;
revoke all on public.cerca_moderation_history from public, anon, authenticated;

-- 4. Campañas de publicidad directa para negocios locales
create table if not exists public.cerca_ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  advertiser text not null check (char_length(btrim(advertiser)) between 2 and 120),
  campaign_type text not null check (campaign_type in ('banner_top','in_feed','category_sponsor','featured_listing','campaign_page')),
  title text not null check (char_length(btrim(title)) between 2 and 120),
  short_text text not null default '',
  image_url text not null default '',
  target_url text not null default '',
  category text not null default 'Todos',
  locality text not null default '',
  device_target text not null default 'all' check (device_target in ('all','mobile','desktop')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  status text not null default 'active' check (status in ('pending','active','paused','finished')),
  agreed_price_eur numeric(10,2) not null default 0,
  payment_method text not null default 'bizum' check (payment_method in ('bizum','transferencia','factura')),
  internal_notes text not null default '',
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.cerca_ad_campaigns enable row level security;
revoke all on public.cerca_ad_campaigns from public, anon, authenticated;
grant select (id,advertiser,campaign_type,title,short_text,image_url,target_url,category,locality,device_target,starts_at,expires_at,status)
  on public.cerca_ad_campaigns to anon, authenticated;

drop policy if exists cerca_public_reads_active_campaigns on public.cerca_ad_campaigns;
create policy cerca_public_reads_active_campaigns on public.cerca_ad_campaigns
for select to anon, authenticated using (
  status = 'active' and starts_at <= now() and expires_at >= now()
);

-- 5. Configuración general de la aplicación y monetización
create table if not exists public.cerca_app_settings (
  id integer primary key default 1 check (id = 1),
  adsense_enabled boolean not null default false,
  adsense_client text not null default '',
  adsense_slot text not null default '',
  campaigns_enabled boolean not null default true,
  default_locality text not null default 'Pilar de la Horadada',
  default_radius_km integer not null default 5,
  hero_title text not null default 'Negocios cerca de ti',
  legal_owner_name text not null default 'Titular de Cerca de Ti, para Ti',
  legal_address text not null default 'Pilar de la Horadada (Alicante), España',
  updated_at timestamptz not null default now()
);
insert into public.cerca_app_settings (id) values (1) on conflict (id) do nothing;
alter table public.cerca_app_settings enable row level security;
revoke all on public.cerca_app_settings from public, anon, authenticated;
grant select (id,adsense_enabled,adsense_client,adsense_slot,campaigns_enabled,default_locality,default_radius_km,hero_title,legal_owner_name,legal_address)
  on public.cerca_app_settings to anon, authenticated;

drop policy if exists cerca_public_reads_settings on public.cerca_app_settings;
create policy cerca_public_reads_settings on public.cerca_app_settings
for select to anon, authenticated using (true);

-- 6. Eventos de analítica (visitas, búsquedas, llamadas, WhatsApp, anuncios)
create table if not exists public.cerca_analytics_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (event_type in ('page_view','search','listing_view','call_click','whatsapp_click','ad_impression','ad_click')),
  listing_id uuid references public.cerca_listings(id) on delete cascade,
  campaign_id uuid references public.cerca_ad_campaigns(id) on delete cascade,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.cerca_analytics_events enable row level security;
revoke all on public.cerca_analytics_events from public, anon, authenticated;

create or replace function public.cerca_track_event(
  p_event_type text,
  p_listing_id uuid default null,
  p_campaign_id uuid default null,
  p_meta jsonb default '{}'::jsonb
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_event_type not in ('page_view','search','listing_view','call_click','whatsapp_click','ad_impression','ad_click') then
    return;
  end if;
  insert into public.cerca_analytics_events(event_type, listing_id, campaign_id, meta)
  values (p_event_type, p_listing_id, p_campaign_id, coalesce(p_meta, '{}'::jsonb));

  if p_campaign_id is not null then
    if p_event_type = 'ad_impression' then
      update public.cerca_ad_campaigns set impressions = impressions + 1 where id = p_campaign_id;
    elsif p_event_type = 'ad_click' then
      update public.cerca_ad_campaigns set clicks = clicks + 1 where id = p_campaign_id;
    end if;
  end if;
end;
$$;
revoke all on function public.cerca_track_event(text,uuid,uuid,jsonb) from public;
grant execute on function public.cerca_track_event(text,uuid,uuid,jsonb) to anon, authenticated;

-- 7. Envío gratuito con anti-spam, límite diario (5/24h) y soporte OSM claim
create or replace function public.cerca_submit_listing(p_listing jsonb, p_method text default null, p_reference_note text default '')
returns uuid language plpgsql security invoker set search_path = ''
as $$
declare
  v_id uuid;
  v_recent integer;
  v_lat double precision;
  v_lon double precision;
  v_title text;
  v_desc text;
  v_source text;
  v_email text;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if not cerca_private.has_current_consent() then raise exception 'legal_consent_required'; end if;

  -- Límite anti-spam: máximo 5 envíos por usuario en 24 horas
  select count(*) into v_recent
  from public.cerca_listings
  where owner_id = auth.uid() and created_at > now() - interval '24 hours';
  if v_recent >= 5 then raise exception 'rate_limit_exceeded'; end if;

  v_title := btrim(coalesce(p_listing->>'title',''));
  v_desc := btrim(coalesce(p_listing->>'description',''));
  if v_title ~* 'https?://|www\.' or v_desc ~* 'https?://|www\.' then
    raise exception 'links_not_allowed';
  end if;

  v_lat := nullif(p_listing->>'latitude','')::double precision;
  v_lon := nullif(p_listing->>'longitude','')::double precision;
  if (v_lat is null) <> (v_lon is null) then raise exception 'latitude_and_longitude_must_be_provided_together'; end if;
  if v_lat is not null and (v_lat < -90 or v_lat > 90 or v_lon < -180 or v_lon > 180) then raise exception 'invalid_coordinates'; end if;

  v_source := case when coalesce(p_listing->>'source','own') = 'osm_claim' then 'osm_claim' else 'own' end;

  insert into public.cerca_listings(
    owner_id, listing_type, title, category, locality, address, opening_hours,
    description, contact_phone, plan, price_cents, payment_status, publication_status,
    latitude, longitude, osm_id, source
  ) values (
    auth.uid(), 'business', v_title, p_listing->>'category', btrim(p_listing->>'locality'),
    coalesce(btrim(p_listing->>'address'),''), coalesce(btrim(p_listing->>'opening_hours'),''),
    v_desc, btrim(p_listing->>'contact_phone'), 'directory_free', 0, 'not_required', 'pending',
    v_lat, v_lon, nullif(btrim(coalesce(p_listing->>'osm_id','')),''), v_source
  ) returning id into v_id;

  select email into v_email from auth.users where id = auth.uid();
  insert into public.cerca_moderation_history(listing_id, listing_title, action, actor_id, actor_email)
  values (v_id, v_title, 'created', auth.uid(), coalesce(v_email,''));

  return v_id;
end;
$$;

-- 8. Revisión de moderación con motivo y trazabilidad
create or replace function public.cerca_admin_review_listing(
  p_listing_id uuid,
  p_approve boolean,
  p_reason text default ''
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_title text;
  v_email text;
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  select title into v_title from public.cerca_listings where id = p_listing_id for update;
  if not found then raise exception 'listing_not_found'; end if;
  select email into v_email from auth.users where id = auth.uid();

  if p_approve then
    update public.cerca_listings set
      publication_status = 'published',
      starts_at = coalesce(starts_at, now()),
      expires_at = null,
      rejection_reason = '',
      moderated_by = auth.uid(),
      moderated_at = now(),
      updated_at = now()
    where id = p_listing_id;

    insert into public.cerca_moderation_history(listing_id, listing_title, action, actor_id, actor_email)
    values (p_listing_id, v_title, 'approved', auth.uid(), coalesce(v_email,''));
  else
    update public.cerca_listings set
      publication_status = 'rejected',
      rejection_reason = left(btrim(coalesce(p_reason,'')), 300),
      moderated_by = auth.uid(),
      moderated_at = now(),
      updated_at = now()
    where id = p_listing_id;

    insert into public.cerca_moderation_history(listing_id, listing_title, action, actor_id, actor_email, reason)
    values (p_listing_id, v_title, 'rejected', auth.uid(), coalesce(v_email,''), left(btrim(coalesce(p_reason,'')), 300));
  end if;
end;
$$;
revoke all on function public.cerca_admin_review_listing(uuid,boolean,text) from public, anon;
grant execute on function public.cerca_admin_review_listing(uuid,boolean,text) to authenticated;

-- 9. RPCs del Supergestor (historial, campañas, analítica, settings, admins)
create or replace function public.cerca_admin_moderation_history(p_limit integer default 60)
returns table(id uuid, listing_id uuid, listing_title text, action text, actor_email text, reason text, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  return query
  select h.id, h.listing_id, h.listing_title, h.action, h.actor_email, h.reason, h.created_at
  from public.cerca_moderation_history h
  order by h.created_at desc
  limit greatest(1, least(coalesce(p_limit,60), 200));
end;
$$;
revoke all on function public.cerca_admin_moderation_history(integer) from public, anon;
grant execute on function public.cerca_admin_moderation_history(integer) to authenticated;

create or replace function public.cerca_admin_list_campaigns()
returns setof public.cerca_ad_campaigns
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  return query select * from public.cerca_ad_campaigns order by created_at desc limit 100;
end;
$$;
revoke all on function public.cerca_admin_list_campaigns() from public, anon;
grant execute on function public.cerca_admin_list_campaigns() to authenticated;

create or replace function public.cerca_admin_upsert_campaign(p_campaign jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  v_id := nullif(p_campaign->>'id','')::uuid;
  if v_id is null then
    insert into public.cerca_ad_campaigns(
      advertiser, campaign_type, title, short_text, image_url, target_url,
      category, locality, device_target, starts_at, expires_at, status,
      agreed_price_eur, payment_method, internal_notes, created_by
    ) values (
      p_campaign->>'advertiser', p_campaign->>'campaign_type', p_campaign->>'title',
      coalesce(p_campaign->>'short_text',''), coalesce(p_campaign->>'image_url',''),
      coalesce(p_campaign->>'target_url',''), coalesce(nullif(p_campaign->>'category',''),'Todos'),
      coalesce(p_campaign->>'locality',''), coalesce(nullif(p_campaign->>'device_target',''),'all'),
      coalesce((p_campaign->>'starts_at')::timestamptz, now()),
      coalesce((p_campaign->>'expires_at')::timestamptz, now() + interval '30 days'),
      coalesce(nullif(p_campaign->>'status',''),'active'),
      coalesce((p_campaign->>'agreed_price_eur')::numeric, 0),
      coalesce(nullif(p_campaign->>'payment_method',''),'bizum'),
      coalesce(p_campaign->>'internal_notes',''), auth.uid()
    ) returning id into v_id;
  else
    update public.cerca_ad_campaigns set
      advertiser = coalesce(p_campaign->>'advertiser', advertiser),
      campaign_type = coalesce(p_campaign->>'campaign_type', campaign_type),
      title = coalesce(p_campaign->>'title', title),
      short_text = coalesce(p_campaign->>'short_text', short_text),
      image_url = coalesce(p_campaign->>'image_url', image_url),
      target_url = coalesce(p_campaign->>'target_url', target_url),
      category = coalesce(p_campaign->>'category', category),
      locality = coalesce(p_campaign->>'locality', locality),
      device_target = coalesce(p_campaign->>'device_target', device_target),
      agreed_price_eur = coalesce((p_campaign->>'agreed_price_eur')::numeric, agreed_price_eur),
      payment_method = coalesce(p_campaign->>'payment_method', payment_method),
      internal_notes = coalesce(p_campaign->>'internal_notes', internal_notes),
      updated_at = now()
    where id = v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.cerca_admin_upsert_campaign(jsonb) from public, anon;
grant execute on function public.cerca_admin_upsert_campaign(jsonb) to authenticated;

create or replace function public.cerca_admin_set_campaign_status(p_campaign_id uuid, p_status text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  if p_status not in ('pending','active','paused','finished') then raise exception 'invalid_status'; end if;
  update public.cerca_ad_campaigns set status = p_status, updated_at = now() where id = p_campaign_id;
end;
$$;
revoke all on function public.cerca_admin_set_campaign_status(uuid,text) from public, anon;
grant execute on function public.cerca_admin_set_campaign_status(uuid,text) to authenticated;

create or replace function public.cerca_admin_update_settings(p_settings jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  update public.cerca_app_settings set
    adsense_enabled = coalesce((p_settings->>'adsense_enabled')::boolean, adsense_enabled),
    adsense_client = coalesce(p_settings->>'adsense_client', adsense_client),
    adsense_slot = coalesce(p_settings->>'adsense_slot', adsense_slot),
    campaigns_enabled = coalesce((p_settings->>'campaigns_enabled')::boolean, campaigns_enabled),
    default_locality = coalesce(nullif(p_settings->>'default_locality',''), default_locality),
    default_radius_km = coalesce((p_settings->>'default_radius_km')::integer, default_radius_km),
    hero_title = coalesce(nullif(p_settings->>'hero_title',''), hero_title),
    legal_owner_name = coalesce(p_settings->>'legal_owner_name', legal_owner_name),
    legal_address = coalesce(p_settings->>'legal_address', legal_address),
    updated_at = now()
  where id = 1;
end;
$$;
revoke all on function public.cerca_admin_update_settings(jsonb) from public, anon;
grant execute on function public.cerca_admin_update_settings(jsonb) to authenticated;

create or replace function public.cerca_admin_analytics_summary()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  return jsonb_build_object(
    'page_views', (select count(*) from public.cerca_analytics_events where event_type = 'page_view'),
    'searches', (select count(*) from public.cerca_analytics_events where event_type = 'search'),
    'call_clicks', (select count(*) from public.cerca_analytics_events where event_type = 'call_click'),
    'whatsapp_clicks', (select count(*) from public.cerca_analytics_events where event_type = 'whatsapp_click')
  );
end;
$$;
revoke all on function public.cerca_admin_analytics_summary() from public, anon;
grant execute on function public.cerca_admin_analytics_summary() to authenticated;

create or replace function public.cerca_admin_list_admins()
returns table(user_id uuid, email text, role text, active boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not cerca_private.is_owner() then raise exception 'owner_required'; end if;
  return query
  select a.user_id, u.email::text, a.role, a.active, a.created_at
  from public.cerca_admins a join auth.users u on u.id = a.user_id
  order by a.created_at asc;
end;
$$;
revoke all on function public.cerca_admin_list_admins() from public, anon;
grant execute on function public.cerca_admin_list_admins() to authenticated;

create or replace function public.cerca_admin_manage_admins(p_email text default null, p_user_id uuid default null, p_active boolean default true)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid;
begin
  if auth.uid() is null or not cerca_private.is_owner() then raise exception 'owner_required'; end if;
  if p_user_id is not null then
    v_uid := p_user_id;
  else
    select id into v_uid from auth.users where lower(email) = lower(btrim(coalesce(p_email,''))) limit 1;
  end if;
  if v_uid is null then raise exception 'user_not_found'; end if;
  if exists(select 1 from public.cerca_admins where user_id = v_uid and role = 'owner') and not p_active then
    raise exception 'cannot_disable_owner';
  end if;
  insert into public.cerca_admins(user_id, active, role) values (v_uid, p_active, 'admin')
  on conflict (user_id) do update set active = p_active;
end;
$$;
revoke all on function public.cerca_admin_manage_admins(text,uuid,boolean) from public, anon;
grant execute on function public.cerca_admin_manage_admins(text,uuid,boolean) to authenticated;

-- 10. RGPD: Exportación y borrado de cuenta propia
create or replace function public.cerca_export_own_data()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'authentication_required'; end if;
  return jsonb_build_object(
    'exported_at', now(),
    'user', (select jsonb_build_object('id', u.id, 'email', u.email, 'created_at', u.created_at) from auth.users u where u.id = v_uid),
    'consents', coalesce((select jsonb_agg(c) from public.cerca_user_consents c where c.user_id = v_uid), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(l) from public.cerca_listings l where l.owner_id = v_uid), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.cerca_export_own_data() from public, anon;
grant execute on function public.cerca_export_own_data() to authenticated;

create or replace function public.cerca_delete_own_account()
returns void language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'authentication_required'; end if;
  if exists (select 1 from public.cerca_admins where user_id = v_uid and role = 'owner') then
    raise exception 'owner_cannot_self_delete';
  end if;
  delete from public.cerca_listings where owner_id = v_uid;
  delete from public.cerca_user_consents where user_id = v_uid;
  delete from auth.users where id = v_uid;
end;
$$;
revoke all on function public.cerca_delete_own_account() from public, anon;
grant execute on function public.cerca_delete_own_account() to authenticated;
