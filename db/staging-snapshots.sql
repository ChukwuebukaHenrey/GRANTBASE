-- Staging only. Requires Vault and pgcrypto in extensions. Store the key once.
-- Only the project owner can read the key or run the plaintext recovery helper.
do $$ begin
  if not exists(select from vault.decrypted_secrets where name='grantbase_snapshot_v1') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'grantbase_snapshot_v1');
  end if;
end $$;

create table if not exists app.recovery_point (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  object_name text unique not null,
  cipher_hash bytea not null,
  bytes int not null,
  records int not null,
  relations int not null
);
alter table app.recovery_point enable row level security;
revoke all on app.recovery_point from public, anon, authenticated, service_role;

-- Explicit allowlist. Never include auth, secrets, dispatch, raw payments or event streams.
create or replace function app.snapshot_relations() returns text[]
language sql immutable set search_path=pg_catalog,pg_temp as $$
  select array['public.discipline','public.study_level','public.ng_state','public.opp_type',
    'public.member','public.profile','public.staff','public.organisation','public.programme',
    'public.cycle','public.eligibility_spec','public.cycle_evidence','public.publication_version',
    'public.edge_blocklist','public.submission','public.report','public.source','public.source_feed',
    'public.source_lead','public.source_check','public.save','public.subscriber','public.consent',
    'public.suppression','public.marketing_optout','public.admin_event','app.publication_subject',
    'app.content_author','app.content_author_entity']::text[]
$$;
revoke all on function app.snapshot_relations() from public,anon,authenticated,service_role;

create or replace function app.snapshot_key() returns text language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare k text;
begin
  select decrypted_secret into strict k from vault.decrypted_secrets where name='grantbase_snapshot_v1';
  if k is null or length(k)<>64 then raise exception 'Recovery key unavailable'; end if;
  return k;
end $$;
revoke all on function app.snapshot_key() from public,anon,authenticated,service_role;

-- One MVCC view of every listed table. Bounds cap memory for this small staging dataset.
create or replace function app.snapshot_data() returns jsonb language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare rel text; part jsonb; content jsonb:='{}'; n int:=0; total bigint:=0; size_est bigint;
begin
  foreach rel in array app.snapshot_relations() loop
    execute format('select coalesce(sum(pg_column_size(r)),0) from %s r',rel::regclass) into size_est;
    if size_est>12000000 then raise exception 'Snapshot table exceeds staging capacity'; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(r)),''[]'') from %s r',rel::regclass) into part;
    n:=n+jsonb_array_length(part);
    total:=total+octet_length(part::text);
    if total>16000000 then raise exception 'Snapshot exceeds staging capacity'; end if;
    content:=content || jsonb_build_object(rel,part);
  end loop;
  return jsonb_build_object('version',1,'as_of',now(),'records',n,'data',content);
end $$;
revoke all on function app.snapshot_data() from public,anon,authenticated,service_role;

create or replace function public.prepare_staging_snapshot() returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare content jsonb; ciphertext bytea; path text; uid uuid:=gen_random_uuid();
begin
  perform pg_advisory_xact_lock(128814,1);
  if exists(select from app.recovery_point where
      (verified_at is not null and created_at>=date_trunc('day',now(),'UTC'))
      or created_at>now()-interval '15 minutes') then
    return jsonb_build_object('skipped',true);
  end if;
  content:=app.snapshot_data();
  ciphertext:=extensions.pgp_sym_encrypt(content::text,app.snapshot_key(),'cipher-algo=aes256,compress-algo=1');
  if octet_length(ciphertext)>3000000 then raise exception 'Encrypted staging snapshot exceeds limit'; end if;
  path:='v1/'||to_char(now() at time zone 'UTC','YYYY-MM-DD')||'/'||uid::text||'.pgp';
  insert into app.recovery_point(id,object_name,cipher_hash,bytes,records,relations)
    values(uid,path,sha256(ciphertext),octet_length(ciphertext),(content->>'records')::int,cardinality(app.snapshot_relations()));
  return jsonb_build_object('id',uid,'path',path,'cipher',encode(ciphertext,'base64'));
end $$;

-- Recovery drill loads downloaded bytes into isolated typed row sets without
-- copying constraints, triggers or sequences. No data can flow into live tables.
create or replace function public.verify_staging_snapshot(p_id uuid, p_cipher text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare r app.recovery_point; content jsonb; binary_data bytea; rel text; copy_rows jsonb;
        restored int:=0; idx int:=0;
begin
  select * into strict r from app.recovery_point where id=p_id for update;
  if p_cipher is null or length(p_cipher)>4200000 then raise exception 'Invalid recovery object'; end if;
  binary_data:=decode(p_cipher,'base64');
  if sha256(binary_data)<>r.cipher_hash then raise exception 'Recovery object mismatch'; end if;
  content:=extensions.pgp_sym_decrypt(binary_data,app.snapshot_key())::jsonb;
  if content->>'version' is distinct from '1' then raise exception 'Incorrect recovery format'; end if;
  foreach rel in array app.snapshot_relations() loop
    idx:=idx+1;
    execute format('with restored as materialized (
        select ord, jsonb_populate_record(null::%s,value) as item
        from jsonb_array_elements($1) with ordinality as elem(value,ord))
      select coalesce(jsonb_agg(to_jsonb(item) order by ord),''[]'') from restored',rel::regclass)
      into copy_rows using content->'data'->rel;
    if copy_rows is distinct from content->'data'->rel then raise exception 'Restore mismatch for %',rel; end if;
    restored:=restored+jsonb_array_length(copy_rows);
  end loop;
  if idx<>r.relations or restored<>r.records then raise exception 'Restore totals mismatch'; end if;
  update app.recovery_point set verified_at=now() where id=p_id;
  return jsonb_build_object('verified',true,'relations',idx,'records',restored,'bytes',r.bytes);
end $$;

-- Never prune before a fresh verified backup. Preserve at least the two newest verified copies.
create or replace function public.expired_staging_snapshots() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(r.object_name),'[]') from app.recovery_point r
  where r.created_at<now()-interval '30 days'
    and exists(select from app.recovery_point where verified_at is not null and created_at>now()-interval '24 hours')
    and r.id not in (select id from app.recovery_point where verified_at is not null order by created_at desc limit 2)
$$;
create or replace function public.forget_staging_snapshots(p_paths text[]) returns void
language sql security definer set search_path=pg_catalog,pg_temp as $$
  delete from app.recovery_point where object_name=any(p_paths) and public.expired_staging_snapshots() ? object_name
$$;
revoke all on function public.prepare_staging_snapshot(),public.verify_staging_snapshot(uuid,text),
  public.expired_staging_snapshots(),public.forget_staging_snapshots(text[]) from public,anon,authenticated;
grant execute on function public.prepare_staging_snapshot(),public.verify_staging_snapshot(uuid,text),
  public.expired_staging_snapshots(),public.forget_staging_snapshots(text[]) to service_role;
