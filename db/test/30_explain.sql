-- Checks that the hot paths can use their indexes (seqscan disabled so the planner shows the index it would pick).
set enable_seqscan = off;
create or replace function pg_temp.plan_of(q text) returns text language plpgsql as $$
declare r record; out text := ''; begin for r in execute 'explain ' || q loop out := out || r."QUERY PLAN" || E'\n'; end loop; return out; end $$;
do $$ declare plan text; begin
  plan := pg_temp.plan_of('select 1 from public.click where cycle_id = gen_random_uuid() and ip_hash = ''x'' and at > now() - interval ''10 seconds''');
  if plan not like '%click_burst_idx%' then raise exception 'FAIL: burst filter does not use click_burst_idx: %', plan; end if;
  plan := pg_temp.plan_of('select count(*) from public.outbox where channel = ''email'' and status = ''sent'' and sent_at >= now()');
  if plan not like '%outbox_sent_idx%' then raise exception 'FAIL: quota count does not use outbox_sent_idx: %', plan; end if;
  plan := pg_temp.plan_of('select 1 from public.save where cycle_id = gen_random_uuid()');
  if plan not like '%save_cycle_idx%' then raise exception 'FAIL: notify_savers does not use save_cycle_idx: %', plan; end if;
  raise notice 'ok - X1 hot paths use their indexes';
end $$;
