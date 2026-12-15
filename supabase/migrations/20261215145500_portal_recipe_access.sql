-- The service adapter sends the proof of the local device token. It cannot
-- choose the enrolled PC or use a phone, screen or owner session for a recipe.
create function private.portal_recipe_access(proof text, portal text)
returns public.ulid language sql volatile security definer set search_path='' as $$
  select d.id from private.service_companions d
  cross join (select floor(extract(epoch from clock_timestamp())*1000)::bigint as stamp) t
  where d.kind='extension' and d.revoked_at is null and d.enrolled_at<=t.stamp and d.expires_at>t.stamp
    and portal in ('pathao','foodpanda') and portal=any(d.sources)
    and d.token_hash=case when proof~'^[a-f0-9]{64}$' then decode(proof,'hex') end
$$;
revoke all on function private.portal_recipe_access(text,text) from public,anon,authenticated,service_role;
grant execute on function private.portal_recipe_access(text,text) to service_role;
create function public.portal_recipe_access(p_proof text,p_source text)
returns public.ulid language sql volatile security invoker set search_path='' as $$
  select private.portal_recipe_access(p_proof,p_source)
$$;
revoke all on function public.portal_recipe_access(text,text) from public,anon,authenticated,service_role;
grant execute on function public.portal_recipe_access(text,text) to service_role;
