-- Keep the currently published legal version and the pending release version valid.
-- The obsolete 2026-11-26-v1 acceptance is intentionally not accepted.
create or replace function cerca_private.has_current_consent()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.cerca_user_consents c
    where c.user_id = (select auth.uid())
      and (
        (c.terms_version = '2026-12-03-v1' and c.privacy_version = '2026-12-03-v1')
        or
        (c.terms_version = '2026-12-04-v2' and c.privacy_version = '2026-12-04-v2')
      )
  )
  and not exists (
    select 1
    from cerca_private.user_blocks b
    where b.user_id = (select auth.uid())
  );
$$;

revoke all on function cerca_private.has_current_consent() from public;
grant execute on function cerca_private.has_current_consent() to authenticated;
