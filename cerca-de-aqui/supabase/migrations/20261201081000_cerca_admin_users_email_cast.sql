-- Cast explícito del correo de auth.users para alinear el tipo varchar con el retorno text del RPC.
create or replace function cerca_private.admin_list_users(p_search text default '',p_limit integer default 50,p_offset integer default 0)
returns table(user_id uuid,email text,display_name text,created_at timestamptz,last_sign_in_at timestamptz,is_blocked boolean,blocked_reason text,blocked_at timestamptz)
language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or not cerca_private.is_admin() then raise exception 'not_authorized'; end if;
  return query
  select u.id,u.email::text,
    coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.raw_user_meta_data->>'name',''),nullif(u.raw_user_meta_data->>'display_name',''),'Usuario')::text,
    u.created_at,u.last_sign_in_at,(b.user_id is not null),b.reason,b.blocked_at
  from auth.users u left join cerca_private.user_blocks b on b.user_id=u.id
  where coalesce(p_search,'')='' or coalesce(u.email,'') ilike '%'||left(p_search,100)||'%'
     or coalesce(u.raw_user_meta_data->>'full_name','') ilike '%'||left(p_search,100)||'%'
     or coalesce(u.raw_user_meta_data->>'name','') ilike '%'||left(p_search,100)||'%'
  order by u.created_at desc limit greatest(1,least(coalesce(p_limit,50),100)) offset greatest(coalesce(p_offset,0),0);
end;
$$;
