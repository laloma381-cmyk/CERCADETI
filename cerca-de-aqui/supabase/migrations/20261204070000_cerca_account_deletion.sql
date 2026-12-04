-- Implement the Cerca-specific account deletion RPC used by the app.
-- It is intentionally separate from delete_my_account(), which belongs to CAJUMA.
create or replace function public.cerca_delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  if exists (
    select 1
    from public.cerca_admins
    where user_id = v_user_id
      and role = 'owner'
      and active = true
  ) then
    raise exception 'owner_account_transfer_required';
  end if;

  -- Remove only files owned by this user in the Cerca business-photo bucket.
  delete from storage.objects
  where bucket_id = 'cerca-business-photos'
    and (
      owner_id = v_user_id::text
      or (storage.foldername(name))[1] = v_user_id::text
    );

  delete from public.cerca_listings
  where owner_id = v_user_id;

  delete from public.cerca_user_consents
  where user_id = v_user_id;

  delete from public.cerca_admins
  where user_id = v_user_id
    and role <> 'owner';

  delete from auth.users
  where id = v_user_id;
end;
$function$;

revoke all on function public.cerca_delete_own_account() from public, anon;
grant execute on function public.cerca_delete_own_account() to authenticated;
