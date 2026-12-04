-- Align the server-side consent gate with the current legal documents in app-config.js.
-- Previous consent rows are retained as an audit trail; users must accept the current versions.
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
      and c.terms_version = '2026-12-04-v2'
      and c.privacy_version = '2026-12-04-v2'
  )
  and not exists (
    select 1
    from cerca_private.user_blocks b
    where b.user_id = (select auth.uid())
  );
$$;

revoke all on function cerca_private.has_current_consent() from public;
grant execute on function cerca_private.has_current_consent() to authenticated;
