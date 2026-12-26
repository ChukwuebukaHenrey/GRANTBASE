-- All charges and recipients are synthetic, all changes rolled back.
begin;
select t.as_owner();
truncate public.outbox, app.direct_email_charge;
select t.ok(not exists (
  select 1 from unnest(array['anon','authenticated']) r
   where has_function_privilege(r,'public.claim_budgeted_email(text,int,int,int,int,int)','execute')
      or has_function_privilege(r,'public.reserve_direct_email(int,int)','execute'))
  and not has_table_privilege('service_role','app.direct_email_charge','select,insert,update,delete'),
  'MQ01 claims are restricted and raw charge records private');

insert into public.outbox(channel,priority,template,recipient,dedupe_key)
select 'email','P1','cycle_corrected','budget@example.invalid','budget:'||n from generate_series(1,300) n;
update public.outbox set status='sent',sent_at=now()-interval '25 hours' where dedupe_key='budget:300';
update public.outbox set status='dead',handed_at=now(),last_error='delivery unknown: timeout' where dedupe_key='budget:299';
set local role service_role;
select t.ok(not public.reserve_direct_email(275,null) and not public.reserve_direct_email(275,26)
   and not exists(select from public.claim_budgeted_email('all',275,200,null,10,42)),
   'MQ02 absent provider balance stops delivery, unknown handoffs still cost a slot');
select t.ok(public.reserve_direct_email(275,300),'MQ03 direct mail reserves a shared slot');
select t.ok((select count(*)=273 from public.claim_budgeted_email('all',9999,9999,300,1000,0)),
  'MQ04 remaining 273 slots after one direct charge and one uncertain handoff');
select t.ok(not exists(select from public.outbox_claim('email',9999,0,1000))
  and not public.reserve_direct_email(275,300),'MQ05 direct and legacy callers cannot exceed 275');
reset role;
truncate public.outbox, app.direct_email_charge;
insert into public.subscriber(email,status,confirmed_at,unsubscribe_token_hash)
select 'cap-'||i||'@example.invalid','active',now(),app.sha256_hex('cap:'||i) from generate_series(1,1000) i;
insert into public.outbox(channel,priority,template,recipient,dedupe_key)
select 'email','P3', case when i%2=0 then 'daily_digest' else 'weekly_digest' end,
  'cap-'||i||'@example.invalid','digest-test:'||i from generate_series(1,1000) i;
set local role service_role;
select t.ok((select count(*)=3 from public.claim_budgeted_email('all',275,3,300,500,42)),
  'MQ06 explicit smaller digest ceiling wins');
select t.ok(not exists(select from public.claim_budgeted_email('all',275,200,28,500,0)),
  'MQ07 provider headroom and existing reservations constrain a stale balance');
select t.ok((select count(*)=1 from public.claim_budgeted_email('all',275,200,29,500,0)),
  'MQ07a one extra credit permits exactly one more delivery');
select t.ok((select count(*)=196 from public.claim_budgeted_email('all',275,9999,300,1000,0)),
  'MQ08 daily and weekly share 200 slots across 1000 subscribers');
select t.ok((select count(*)=800 from public.outbox where status='pending')
  and not exists(select from public.claim_budgeted_email('all',275,200,300,1000,42)),
  'MQ09 excess subscribers are not handed to the provider');
rollback;
