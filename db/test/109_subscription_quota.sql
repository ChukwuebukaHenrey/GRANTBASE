-- Isolated confirmation quota fixtures. No mail is sent.
begin;
delete from public.quota_counter where key = 'confirm_mail';

create function pg_temp.quota_ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

select pg_temp.quota_ok(has_function_privilege('service_role', 'public.subscribe_request(text,text[],text,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.subscribe_request(text,text[],text,text,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'app.subscribe_mailbox_hash(text)', 'execute')
  and not has_table_privilege('authenticated', 'public.subscribe_request_log', 'select'),
  'SQ01 signup stays service only and keeps quota evidence private');

set local role service_role;
select public.subscribe_request('Quota.Fixture109+Selected@googlemail.com', '{digest_email}', 'v1', 'sq109-a', 'sq109-original', 'sq109-unsub');
select public.subscribe_request('QuotaFixture109@gmail.com', '{digest_email}', 'v2', 'sq109-b', 'sq109-other1', 'sq109-other1') ->> 'status' as first,
       public.subscribe_request('Quota.Fixture109+Other@gmail.com', '{digest_email}', 'v2', 'sq109-c', 'sq109-other2', 'sq109-other2') ->> 'status' as second
\gset alias_
select public.subscribe_request(address, '{digest_email}', 'v1', 'sq109-d', address, address)
from (values ('quota.fixture109+one@example.invalid'), ('quotafixture109+two@example.invalid'),
             ('differentfixture109@gmail.com')) as fixture(address);
reset role;

select pg_temp.quota_ok(:'alias_first' = 'pending_confirmation' and :'alias_second' = 'pending_confirmation'
  and (select count(*) = 3 and count(*) filter (where queued) = 1 and count(distinct email_hash) = 1
       from public.subscribe_request_log where ip_hash in ('sq109-a', 'sq109-b', 'sq109-c'))
  and (select count(*) = 1 and bool_and(email = 'quota.fixture109+selected@googlemail.com' and pending_text_version = 'v1'
       and confirm_token_hash = app.sha256_hex('sq109-original') and unsubscribe_token_hash = app.sha256_hex('sq109-unsub'))
       from public.subscriber where app.subscribe_mailbox_hash(email) = app.subscribe_mailbox_hash('quotafixture109@gmail.com'))
  and exists (select from public.outbox where recipient = 'quota.fixture109+selected@googlemail.com' and priority = 'P0' and status = 'pending'),
  'SQ02 Gmail aliases share the 24-hour quota without superseding the first confirmation or rewriting its address');
select pg_temp.quota_ok((select count(*) = 3 from public.outbox where template = 'subscribe_confirm' and recipient in
  ('quota.fixture109+one@example.invalid', 'quotafixture109+two@example.invalid', 'differentfixture109@gmail.com')),
  'SQ03 independent mailboxes and non-Gmail local parts keep their own quotas');

insert into public.subscribe_request_log(email_hash, ip_hash, queued, at)
select app.subscribe_mailbox_hash('quotaremaining109@gmail.com'), 'sq109-week', true, now() - make_interval(days => age)
from unnest(array[2, 4, 6]) age;
select public.subscribe_request('Quota.Remaining109+again@googlemail.com', '{digest_email}', 'v1', 'sq109-week', 'later', 'later');
select pg_temp.quota_ok(not exists (select from public.outbox where recipient = 'quota.remaining109+again@googlemail.com'),
  'SQ04 Gmail alias confirmations count across the seven-day window');

-- Simulate an exact-address quota record from before the migration and apply
-- it again. The current outbox row remains the one eligible for confirmation.
select public.subscribe_request('Quota.FixtureLegacy109+Original@googlemail.com', '{digest_email}', 'v1', 'sq109-legacy', 'legacy', 'legacy');
update public.subscribe_request_log set email_hash = app.sha256_hex('quota.fixturelegacy109+original@googlemail.com') where ip_hash = 'sq109-legacy';
create temp table sq109_prior as select * from public.outbox where recipient = 'quota.fixturelegacy109+original@googlemail.com';
\ir ../migrations/0024_subscription_quota.sql
select public.subscribe_request('quotafixturelegacy109@gmail.com', '{digest_email}', 'v2', 'sq109-after', 'after', 'after');
select pg_temp.quota_ok((select count(*) = 2 and count(distinct email_hash) = 1 and count(*) filter (where queued) = 1
  from public.subscribe_request_log where ip_hash in ('sq109-legacy', 'sq109-after'))
  and (select count(*) = 1 and bool_and(to_jsonb(o) = to_jsonb(p)) from public.outbox o join sq109_prior p using(id))
  and not exists (select from public.outbox where recipient = 'quotafixturelegacy109@gmail.com'),
  'SQ05 migration retains known earlier quota records and preserves the queued confirmation verbatim');

rollback;
