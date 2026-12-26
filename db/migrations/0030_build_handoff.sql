-- A build already handed to Pages may have read its snapshot before a second
-- approval. Only a still-pending job can safely represent both approvals.
create or replace function app.enqueue_build(p_reason text) returns void
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  perform pg_advisory_xact_lock(7626,3);
  perform 1 from public.outbox where channel='build' and template='site_build'
    and status='pending' and next_attempt_at<=now() order by id limit 1 for update;
  if found then return; end if;
  insert into public.outbox(channel,priority,template,payload,dedupe_key)
    values('build','P1','site_build',jsonb_build_object('reason',p_reason),'build:'||gen_random_uuid());
end $$;
