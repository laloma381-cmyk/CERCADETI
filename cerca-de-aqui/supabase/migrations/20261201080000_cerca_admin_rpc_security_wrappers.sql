-- Mantiene los RPC públicos como SECURITY INVOKER y traslada las operaciones privilegiadas
-- al esquema privado, donde cada función vuelve a comprobar el rol de administrador.

create or replace function cerca_private.admin_list_users(p_search text default '',p_limit integer default 50,p_offset integer default 0)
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
revoke all on function cerca_private.admin_list_users(text,integer,integer) from public,anon;
grant execute on function cerca_private.admin_list_users(text,integer,integer) to authenticated;

create or replace function public.cerca_admin_list_users(p_search text default '',p_limit integer default 50,p_offset integer default 0)
returns table(user_id uuid,email text,display_name text,created_at timestamptz,last_sign_in_at timestamptz,is_blocked boolean,blocked_reason text,blocked_at timestamptz)
language sql stable security invoker set search_path=''
as $$ select * from cerca_private.admin_list_users(p_search,p_limit,p_offset); $$;
revoke all on function public.cerca_admin_list_users(text,integer,integer) from public,anon;
grant execute on function public.cerca_admin_list_users(text,integer,integer) to authenticated;

create or replace function cerca_private.set_user_block(p_user_id uuid,p_blocked boolean,p_reason text default '')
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
revoke all on function cerca_private.set_user_block(uuid,boolean,text) from public,anon;
grant execute on function cerca_private.set_user_block(uuid,boolean,text) to authenticated;

create or replace function public.cerca_admin_set_user_block(p_user_id uuid,p_blocked boolean,p_reason text default '')
returns void language sql security invoker set search_path=''
as $$ select cerca_private.set_user_block(p_user_id,p_blocked,p_reason); $$;
revoke all on function public.cerca_admin_set_user_block(uuid,boolean,text) from public,anon;
grant execute on function public.cerca_admin_set_user_block(uuid,boolean,text) to authenticated;

create or replace function cerca_private.is_user_blocked()
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from cerca_private.user_blocks b where b.user_id=(select auth.uid())); $$;
revoke all on function cerca_private.is_user_blocked() from public,anon;
grant execute on function cerca_private.is_user_blocked() to authenticated;

create or replace function public.cerca_is_user_blocked()
returns boolean language sql stable security invoker set search_path=''
as $$ select cerca_private.is_user_blocked(); $$;
revoke all on function public.cerca_is_user_blocked() from public,anon;
grant execute on function public.cerca_is_user_blocked() to authenticated;
