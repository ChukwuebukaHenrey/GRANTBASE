-- Staging only. Install after staging-snapshots.sql. Provision the same dedicated
-- 32 random bytes (lowercase hex) in Vault and the Worker's RECOVERY_TOKEN.
-- The Edge Function can request a short-lived upload signature for a verified
-- object, but cannot read either the signing key or the decryption key.
alter table app.recovery_point add column if not exists offsite_verified_at timestamptz;

create or replace function app.offsite_mac(p_kind text, r app.recovery_point, p_issued bigint)
returns text language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare token text; message text;
begin
  select decrypted_secret into token from vault.decrypted_secrets
    where name='grantbase_staging_recovery_token';
  if token is null or token !~ '^[0-9a-f]{64}$' then raise exception 'Offsite signing unavailable'; end if;
  message:=concat_ws('|','grantbase-staging-v1',p_kind,r.object_name,encode(r.cipher_hash,'hex'),
    r.bytes,floor(extract(epoch from r.created_at))::bigint,p_issued);
  return encode(extensions.hmac(convert_to(message,'UTF8'),decode(token,'hex'),'sha256'),'hex');
end $$;
revoke all on function app.offsite_mac(text,app.recovery_point,bigint) from public,anon,authenticated,service_role;

-- A duplicate daily run may still need to retry an incomplete offsite upload.
create or replace function public.prepare_staging_offsite(p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare r app.recovery_point; issued bigint:=floor(extract(epoch from now()))::bigint;
begin
  select * into r from app.recovery_point where verified_at is not null
    and created_at between now()-interval '26 hours' and now()
    and (id=p_id or (p_id is null and created_at>=date_trunc('day',now(),'UTC')))
    order by created_at desc limit 1;
  if not found then raise exception 'Verified staging snapshot unavailable'; end if;
  if r.offsite_verified_at is not null then return jsonb_build_object('skipped',true); end if;
  return jsonb_build_object('id',r.id,'path',r.object_name,'sha256',encode(r.cipher_hash,'hex'),
    'bytes',r.bytes,'created',floor(extract(epoch from r.created_at))::bigint,
    'issued',issued,'signature',app.offsite_mac('upload',r,issued));
end $$;

-- Only a separate receipt signature from a successful KV readback can mark the copy verified.
create or replace function public.confirm_staging_offsite(p_id uuid,p_issued bigint,p_receipt text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare r app.recovery_point;
begin
  select * into r from app.recovery_point where id=p_id and verified_at is not null for update;
  if not found or p_issued is null or p_receipt is null or p_receipt !~ '^[0-9a-f]{64}$'
    or abs(extract(epoch from now())-p_issued)>300
    or p_receipt is distinct from app.offsite_mac('readback',r,p_issued) then return false; end if;
  update app.recovery_point set offsite_verified_at=coalesce(offsite_verified_at,now()) where id=p_id;
  return true;
end $$;
revoke all on function public.prepare_staging_offsite(uuid),public.confirm_staging_offsite(uuid,bigint,text)
  from public,anon,authenticated;
grant execute on function public.prepare_staging_offsite(uuid),public.confirm_staging_offsite(uuid,bigint,text)
  to service_role;
notify pgrst,'reload schema';
