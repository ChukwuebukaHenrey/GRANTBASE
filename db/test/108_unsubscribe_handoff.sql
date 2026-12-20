-- Exercise the link endpoint before and after the irreversible dispatch step.
begin;
select t.ok(not has_function_privilege('anon', fn, 'execute')
            and not has_function_privilege('authenticated', fn, 'execute')
            and has_function_privilege('service_role', fn, 'execute'),
            'UH01 service-only access to ' || fn)
  from unnest(array['public.unsubscribe(text)', 'public.outbox_complete(bigint,boolean,text)']) fn;

insert into public.subscriber(email, status, confirmed_at, unsubscribe_token_hash)
values ('handoff-108@example.invalid', 'active', now(), app.sha256_hex('link-108'))
returning id as subscriber \gset uh_
insert into public.outbox(channel, priority, template, recipient, dedupe_key, payload, status, attempts, claimed_at)
select 'email', priority, template, 'Handoff-108@example.invalid', 'uh108-' || label,
       '{"private":"fixture"}', status, 1, case when status = 'sending' then now() end
from (values
  ('pending', 'P3', 'weekly_digest', 'pending'),
  ('claimed', 'P4', 'partner_message', 'sending'),
  ('confirm', 'P0', 'subscribe_confirm', 'sending'),
  ('handoff', 'P3', 'weekly_digest', 'sending'),
  ('account', 'P0', 'account_notice', 'pending'),
  ('reminder', 'P1', 'deadline_reminder', 'pending')
) q(label, priority, template, status);
select id as handed from public.outbox where dedupe_key = 'uh108-handoff' \gset uh_
select id as claimed from public.outbox where dedupe_key = 'uh108-claimed' \gset uh_

set local role service_role;
select t.ok(public.outbox_handoff(:uh_handed), 'UH02 the active subscriber reaches provider handoff');
savepoint handed;
select t.ok(public.unsubscribe('link-108') = 'unsubscribed', 'UH03 withdrawing consent succeeds during delivery');
select t.ok(public.unsubscribe('link-108') = 'unsubscribed' and public.unsubscribe('invalid-108') = 'invalid',
            'UH04 a repeated withdrawal succeeds and unknown links remain invalid');
select t.ok((select count(*) = 1 from public.consent where subject_id = :'uh_subscriber'
             and purpose = 'digest_email' and not granted and source = 'unsubscribe_link'),
            'UH05 only one withdrawal is recorded');
select t.ok((select count(*) = 3 and bool_and(status = 'skipped' and recipient is null and payload = '{}'
             and handed_at is null and last_error = 'unsubscribed') from public.outbox
             where dedupe_key in ('uh108-pending','uh108-claimed','uh108-confirm')),
            'UH06 pending and unhanded subscriber mail is cancelled and scrubbed');
select t.ok(not public.outbox_handoff(:uh_claimed) and public.outbox_complete(:uh_claimed, true) = 'ignored',
            'UH07 stale callbacks cannot revive a cancelled claim');
select t.ok((select count(*) = 2 and bool_and(status = 'pending' and recipient is not null and payload ? 'private')
             from public.outbox where dedupe_key in ('uh108-account','uh108-reminder')),
            'UH08 account and reminder messages are unaffected');
select t.ok((select status = 'sending' and handed_at = now() and claimed_at = now() and attempts = 1
             and recipient is null and payload = '{}' and last_error is null from public.outbox where id = :uh_handed),
            'UH09 handoff and reconciliation state survive without a recipient or payload');
savepoint withdrawn;

select t.ok(public.outbox_complete(:uh_handed, true) = 'sent', 'UH10 the provider can still confirm success');
select t.ok(public.outbox_complete(:uh_handed, true) = 'ignored'
            and public.outbox_complete(:uh_handed, false, 'brevo 503') = 'ignored'
            and (select status = 'sent' and sent_at is not null from public.outbox where id = :uh_handed),
            'UH11 duplicate completions never reverse a recorded success');
rollback to withdrawn;

select t.ok(public.outbox_complete(:uh_handed, false, 'brevo 503') = 'skipped',
            'UH12 a definite rejection after withdrawal cannot queue a retry');
select t.ok((select status = 'skipped' and last_error = 'unsubscribed' and recipient is null
             from public.outbox where id = :uh_handed), 'UH13 a rejected withdrawal is terminal');
rollback to withdrawn;

select t.ok(public.outbox_complete(:uh_handed, false, 'connection reset') = 'dead',
            'UH14 an ambiguous response remains reviewable');
select t.ok(public.outbox_complete(:uh_handed, true) = 'sent', 'UH15 late acceptance resolves uncertain delivery');
rollback to withdrawn;

reset role;
update public.outbox set claimed_at = now() - interval '16 minutes' where id = :uh_handed;
select public.outbox_recover_stuck();
select t.ok((select status = 'dead' and last_error like 'delivery unknown%' and recipient is null
             from public.outbox where id = :uh_handed), 'UH16 lost completion is recovered without a retry');
select t.ok(public.outbox_complete(:uh_handed, true) = 'sent', 'UH17 recovery still accepts a late success');
rollback to handed;

select t.ok(public.outbox_complete(:uh_handed, false, 'brevo 503') = 'retry',
            'UH18 a subscribed recipient can still retry after an explicit rejection');
select public.unsubscribe('link-108');
select t.ok((select status = 'skipped' and recipient is null from public.outbox where id = :uh_handed),
            'UH19 withdrawal also cancels a retry queued before opt-out');
rollback;
