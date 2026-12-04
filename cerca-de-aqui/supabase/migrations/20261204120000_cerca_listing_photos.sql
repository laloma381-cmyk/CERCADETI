-- Permitir hasta tres fotografías por ficha enviada por su propietario.
alter table public.cerca_listings
  add column if not exists photo_urls text[] not null default '{}';

grant select (photo_urls) on public.cerca_listings to anon, authenticated;

-- Los usuarios autenticados solo pueden subir a su propia carpeta.
drop policy if exists cerca_photo_owner_insert on storage.objects;
create policy cerca_photo_owner_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'cerca-business-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create or replace function public.cerca_submit_listing(
  p_listing jsonb,
  p_method text default null,
  p_reference_note text default ''
)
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
  v_photo_urls text[];
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if not cerca_private.has_current_consent() then raise exception 'legal_consent_required'; end if;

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
  select coalesce(array_agg(url), '{}'::text[]) into v_photo_urls
  from jsonb_array_elements_text(coalesce(p_listing->'photo_urls','[]'::jsonb)) as photos(url);

  if cardinality(v_photo_urls) > 3 then raise exception 'too_many_photos'; end if;
  if exists (select 1 from unnest(v_photo_urls) as u(url) where url !~ '^https://') then
    raise exception 'invalid_photo_url';
  end if;

  insert into public.cerca_listings(
    owner_id, listing_type, title, category, locality, address, opening_hours,
    description, contact_phone, plan, price_cents, payment_status, publication_status,
    latitude, longitude, osm_id, source, photo_url, photo_urls
  ) values (
    auth.uid(), 'business', v_title, p_listing->>'category', btrim(p_listing->>'locality'),
    coalesce(btrim(p_listing->>'address'),''), coalesce(btrim(p_listing->>'opening_hours'),''),
    v_desc, btrim(p_listing->>'contact_phone'), 'directory_free', 0, 'not_required', 'pending',
    v_lat, v_lon, nullif(btrim(coalesce(p_listing->>'osm_id','')),''), v_source,
    coalesce(nullif(p_listing->>'photo_url',''), v_photo_urls[1]), v_photo_urls
  ) returning id into v_id;

  select email into v_email from auth.users where id = auth.uid();
  insert into public.cerca_moderation_history(listing_id, listing_title, action, actor_id, actor_email)
  values (v_id, v_title, 'created', auth.uid(), coalesce(v_email,''));

  return v_id;
end;
$$;

revoke all on function public.cerca_submit_listing(jsonb,text,text) from public;
grant execute on function public.cerca_submit_listing(jsonb,text,text) to authenticated;
