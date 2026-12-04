-- Keep the source filters in the Cerca de Ti admin panel compatible with the live schema.
-- Existing listings are preserved and classified as own by default.
alter table public.cerca_listings
  add column if not exists source text not null default 'own';

alter table public.cerca_listings
  add column if not exists osm_id text;

comment on column public.cerca_listings.source is
  'Listing origin: own for first-party listings or osm_claim for OpenStreetMap claims.';

comment on column public.cerca_listings.osm_id is
  'OpenStreetMap element identifier when a listing is claimed from OSM.';
