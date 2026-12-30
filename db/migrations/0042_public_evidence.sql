-- Keep the internal, immutable snapshot and its original hash. Remove quotes
-- recursively, including evidence on any leaf inside an eligibility rule.
create function app.reference_tree(item jsonb) returns jsonb
language plpgsql immutable strict set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
  case jsonb_typeof(item)
    when 'array' then
      select coalesce(jsonb_agg(app.reference_tree(v) order by n),'[]') into result
        from jsonb_array_elements(item) with ordinality r(v,n);
    when 'object' then
      select coalesce(jsonb_object_agg(k,app.reference_tree(v)),'{}') into result
        from jsonb_each(item) r(k,v) where k not in ('quote','quotes','quote_hash');
      if jsonb_typeof(item->'quote')='string' and item->>'quote' ~ '[^[:space:]]' then
        result:=result || jsonb_build_object('quote_hash',app.sha256_hex(item->>'quote'));
      end if;
    else return item;
  end case;
  return result;
end $$;
revoke all on function app.reference_tree(jsonb) from public,anon,authenticated,service_role;

-- This projection reads only its argument. The private fee matcher still sees
-- the full evidence, even if the only mention of a fee came from a citation.
create function app.public_references(doc jsonb) returns jsonb
language sql immutable strict security definer set search_path=pg_catalog,pg_temp as $$
  select app.reference_tree(doc) || jsonb_build_object('fee_review',
    doc @> '{"fee_required":true}' or app.fee_text(concat_ws(' ',doc->>'fee_note',doc->>'benefit',doc->>'summary',
      (select string_agg(e->>'quote',' ' order by n)
         from jsonb_array_elements(doc->'evidence') with ordinality r(e,n)))))
$$;
revoke all on function app.public_references(jsonb) from public;
grant execute on function app.public_references(jsonb) to anon,authenticated,service_role;

-- Use the effective database role, never a JWT claim, session owner or staff
-- flag. Only the catalogue owner and service jobs need the original evidence.
create or replace view public.v_public_cycle with (security_barrier=true) as
  select (case when current_user='service_role' or current_user=(
      select pg_catalog.pg_get_userbyid(relowner) from pg_catalog.pg_class where oid='app.latest_approval'::regclass
    ) then snapshot else app.public_references(snapshot) end)
      || jsonb_build_object('status',status,'version_id',version_id) as doc,
    cycle_id, snapshot->>'programme_slug' as programme_slug, status,
    (snapshot->>'deadline_at')::timestamptz as deadline_at, version_id, snapshot_hash
  from app.latest_approval a
  where status='published' and starts_at <= statement_timestamp() and statement_timestamp() < ends_at
    and not exists(select from public.edge_blocklist b where b.cycle_id=a.cycle_id);

notify pgrst, 'reload schema';
