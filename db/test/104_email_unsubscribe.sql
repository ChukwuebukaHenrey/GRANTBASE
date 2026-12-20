-- Synthetic provider unsubscribe events are scoped to exact normalized addresses.
begin;

create function pg_temp.email_unsubscribe_ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

select date_trunc('second', now()) - interval '1 minute' as event_at,
       '00000000-0000-0104-0000-000000000001'::uuid as member_id,
       '00000000-0000-0104-0000-000000000002'::uuid as other_member_id,
       '00000000-0000-0104-0000-000000000003'::uuid as later_member_id,
       '00000000-0000-0104-0000-000000000004'::uuid as link_member_id,
       '00000000-0000-0104-0000-000000000011'::uuid as subscriber_id
\gset eu_

insert into auth.users(id, email, raw_user_meta_data, email_confirmed_at) values
  (:'eu_member_id', 'Email-Unsubscribe@example.invalid', '{"is_adult":true}', now()),
  (:'eu_other_member_id', 'email-unsubscribe+other@example.invalid', '{"is_adult":true}', now()),
  (:'eu_later_member_id', 'email-unsubscribe-later-reminder@example.invalid', '{"is_adult":true}', now()),
  (:'eu_link_member_id', 'email-unsubscribe-link@example.invalid', '{"is_adult":true}', now());

insert into public.subscriber(id, email, status, created_at, confirmed_at, confirm_requested_at,
                              unsubscribe_token_hash, confirm_token_hash, pending_purposes)
select id, email, status, decision_at - interval '1 second',
       case when status = 'active' then decision_at end, decision_at,
       app.sha256_hex(email || ':unsubscribe'),
       case when status = 'pending' then app.sha256_hex(email || ':confirm') end,
       case when status = 'pending' then array['digest_email'] end
from (values
  (:'eu_subscriber_id'::uuid, 'email-unsubscribe@example.invalid', 'active', :'eu_event_at'::timestamptz - interval '30 seconds'),
  ('00000000-0000-0104-0000-000000000012', 'email-unsubscribe+other@example.invalid', 'active', now()),
  ('00000000-0000-0104-0000-000000000013', 'email-unsubscribe-later-confirm@example.invalid', 'active', now()),
  ('00000000-0000-0104-0000-000000000014', 'email-unsubscribe-later-request@example.invalid', 'pending', now()),
  ('00000000-0000-0104-0000-000000000015', 'email-unsubscribe-earlier-request@example.invalid', 'pending', :'eu_event_at'::timestamptz - interval '30 seconds'),
  ('00000000-0000-0104-0000-000000000016', 'email-unsubscribe-link@example.invalid', 'active', now())
) as s(id, email, status, decision_at);

insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source, at)
select 'subscriber', id, purpose, true, 'v1', 'double_opt_in', confirmed_at
from public.subscriber cross join unnest(array['digest_email', 'marketing_partner']) as purpose
where email like 'email-unsubscribe%@example.invalid' and status = 'active';

insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source, at) values
  ('member', :'eu_member_id', 'reminder_email', true, 'v1', 'account_settings', :'eu_event_at'::timestamptz - interval '30 seconds'),
  ('member', :'eu_member_id', 'profile_matching', true, 'v1', 'account_settings', :'eu_event_at'::timestamptz - interval '30 seconds'),
  ('member', :'eu_other_member_id', 'reminder_email', true, 'v1', 'account_settings', now()),
  ('member', :'eu_later_member_id', 'reminder_email', true, 'v1', 'account_settings', now()),
  ('member', :'eu_link_member_id', 'reminder_email', true, 'v1', 'account_settings', now());

insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key,
                          status, created_at, claimed_at, handed_at, sent_at)
select 'email', priority, recipient, member_id, template, jsonb_build_object('fixture', key), 'eu-104-' || key,
       status, :'eu_event_at'::timestamptz - interval '20 seconds',
       case when status <> 'pending' then :'eu_event_at'::timestamptz - interval '15 seconds' end,
       case when handed then :'eu_event_at'::timestamptz - interval '10 seconds' end,
       case when status = 'sent' then :'eu_event_at'::timestamptz - interval '5 seconds' end
from (values
  ('cancel-digest', 'P3', 'EMAIL-UNSUBSCRIBE@example.invalid', null, 'weekly_digest', 'pending', false),
  ('cancel-partner', 'P4', 'email-unsubscribe@example.invalid', null, 'partner_message', 'sending', false),
  ('cancel-confirm', 'P0', 'email-unsubscribe@example.invalid', null, 'subscribe_confirm', 'pending', false),
  ('cancel-reminder-pending', 'P1', 'email-unsubscribe@example.invalid', :'eu_member_id'::uuid, 'deadline_reminder', 'pending', false),
  ('cancel-reminder-claimed', 'P1', 'email-unsubscribe@example.invalid', :'eu_member_id'::uuid, 'deadline_reminder', 'sending', false),
  ('keep-sent', 'P3', 'email-unsubscribe@example.invalid', null, 'weekly_digest', 'sent', true),
  ('keep-handed', 'P1', 'email-unsubscribe@example.invalid', :'eu_member_id'::uuid, 'deadline_reminder', 'sending', true),
  ('keep-account', 'P0', 'email-unsubscribe@example.invalid', :'eu_member_id'::uuid, 'account_notice', 'pending', false),
  ('keep-other-p0', 'P0', 'email-unsubscribe@example.invalid', null, 'account_notice', 'pending', false),
  ('keep-safety', 'P1', 'email-unsubscribe@example.invalid', :'eu_member_id'::uuid, 'cycle_withdrawn', 'pending', false),
  ('keep-other-address', 'P3', 'email-unsubscribe+other@example.invalid', null, 'weekly_digest', 'pending', false),
  ('keep-other-reminder', 'P1', 'email-unsubscribe+other@example.invalid', :'eu_other_member_id'::uuid, 'deadline_reminder', 'pending', false),
  ('keep-later-confirmation', 'P3', 'email-unsubscribe-later-confirm@example.invalid', null, 'weekly_digest', 'pending', false),
  ('keep-later-request', 'P0', 'email-unsubscribe-later-request@example.invalid', null, 'subscribe_confirm', 'pending', false),
  ('keep-later-reminder', 'P1', 'email-unsubscribe-later-reminder@example.invalid', :'eu_later_member_id'::uuid, 'deadline_reminder', 'pending', false),
  ('earlier-request', 'P0', 'email-unsubscribe-earlier-request@example.invalid', null, 'subscribe_confirm', 'sending', false)
) as q(key, priority, recipient, member_id, template, status, handed);

create temp table email_unsubscribe_preserved as
select * from public.outbox where dedupe_key like 'eu-104-keep-%';

select pg_temp.email_unsubscribe_ok(
  not has_function_privilege('anon', 'public.record_email_unsubscribe(text,timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_email_unsubscribe(text,timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.record_email_unsubscribe(text,timestamptz)', 'execute')
  and not has_function_privilege('anon', 'app.apply_email_unsubscribe(text,timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'app.apply_email_unsubscribe(text,timestamptz)', 'execute')
  and has_function_privilege('service_role', 'app.apply_email_unsubscribe(text,timestamptz)', 'execute'),
  'EU01 the RPC and private helper are available only to the service role among API roles');

set local role service_role;
select public.record_email_unsubscribe('  EMAIL-Unsubscribe@EXAMPLE.INVALID  ', :'eu_event_at') as withdrawn \gset eu_
select public.record_email_unsubscribe('email-unsubscribe@example.invalid', :'eu_event_at') as duplicate \gset eu_
select public.record_email_unsubscribe('email-unsubscribe-unknown@example.invalid', :'eu_event_at') as unknown \gset eu_
select public.record_email_unsubscribe('email-unsubscribe-later-confirm@example.invalid', :'eu_event_at') as stale_confirm \gset eu_
select public.record_email_unsubscribe('email-unsubscribe-later-request@example.invalid', :'eu_event_at') as stale_request \gset eu_
select public.record_email_unsubscribe('email-unsubscribe-later-reminder@example.invalid', :'eu_event_at') as stale_reminder \gset eu_
select public.record_email_unsubscribe('email-unsubscribe-earlier-request@example.invalid', :'eu_event_at') as earlier_request \gset eu_
reset role;

select pg_temp.email_unsubscribe_ok(:'eu_withdrawn'::boolean and not :'eu_duplicate'::boolean and not :'eu_unknown'::boolean,
  'EU02 a normalized address withdraws once and an unknown address is ignored');
select pg_temp.email_unsubscribe_ok(not exists (select from public.subscriber where id = :'eu_subscriber_id')
  and exists (select from public.marketing_optout
              where email_hash = app.sha256_hex('email-unsubscribe@example.invalid')
                and unsubscribe_token_hash = app.sha256_hex('email-unsubscribe@example.invalid:unsubscribe'))
  and public.unsubscribe('email-unsubscribe@example.invalid:unsubscribe') = 'unsubscribed',
  'EU03 provider unsubscribe removes the subscriber and preserves hashed opt-out lookup');
select pg_temp.email_unsubscribe_ok(
  (select count(*) = 2 and array_agg(purpose order by purpose) = array['digest_email', 'marketing_partner']
   from public.consent where subject_id = :'eu_subscriber_id' and subject_type = 'subscriber'
     and not granted and source = 'brevo_webhook')
  and (select count(*) = 1 and bool_and(purpose = 'reminder_email' and source = 'brevo_webhook')
       from public.consent where subject_id = :'eu_member_id' and subject_type = 'member' and not granted),
  'EU04 replay leaves exactly one provider withdrawal for each applicable email purpose');
select pg_temp.email_unsubscribe_ok(
  (select count(*) = 5 and bool_and(status = 'skipped' and recipient is null and member_id is null
                                  and payload = '{}' and handed_at is null)
   from public.outbox where dedupe_key like 'eu-104-cancel-%'),
  'EU05 pending and claimed pre-handoff subscriber mail and deadline reminders are skipped and scrubbed');
select pg_temp.email_unsubscribe_ok(not public.outbox_handoff(
  (select id from public.outbox where dedupe_key = 'eu-104-cancel-reminder-claimed')),
  'EU06 an already claimed reminder cannot be handed off after the unsubscribe');
select pg_temp.email_unsubscribe_ok(not exists (
  select * from email_unsubscribe_preserved
  except
  select * from public.outbox where dedupe_key like 'eu-104-keep-%'
), 'EU07 sent and handed-off mail, account mail, safety mail, other addresses, and newer choices are preserved');
select pg_temp.email_unsubscribe_ok(not :'eu_stale_confirm'::boolean and not :'eu_stale_request'::boolean
  and not :'eu_stale_reminder'::boolean
  and (select status = 'active' from public.subscriber where email = 'email-unsubscribe-later-confirm@example.invalid')
  and (select status = 'pending' from public.subscriber where email = 'email-unsubscribe-later-request@example.invalid')
  and (select granted from public.consent where subject_id = :'eu_later_member_id' and purpose = 'reminder_email'
       order by at desc, id desc limit 1),
  'EU08 a delayed event preserves later confirmation, pending signup, and reminder consent');
select pg_temp.email_unsubscribe_ok(:'eu_earlier_request'::boolean
  and not exists (select from public.subscriber where email = 'email-unsubscribe-earlier-request@example.invalid')
  and (select status = 'skipped' and recipient is null and payload = '{}'
       from public.outbox where dedupe_key = 'eu-104-earlier-request'),
  'EU09 provider unsubscribe cancels a pre-existing pending signup and its claimed confirmation');
select pg_temp.email_unsubscribe_ok(not exists (select from public.suppression where email like 'email-unsubscribe%@example.invalid')
  and not exists (select from public.marketing_optout where email_hash = app.sha256_hex('email-unsubscribe-unknown@example.invalid')),
  'EU10 provider unsubscribe keeps optional consent separate from delivery suppression');

select pg_temp.email_unsubscribe_ok(public.unsubscribe('email-unsubscribe-link@example.invalid:unsubscribe') = 'unsubscribed',
  'EU11 the digest unsubscribe link still works');
select pg_temp.email_unsubscribe_ok((select granted from public.consent
  where subject_id = :'eu_link_member_id' and purpose = 'reminder_email' order by at desc, id desc limit 1),
  'EU12 the digest unsubscribe link preserves reminder consent');

select public.record_bounce('email-unsubscribe-bounce@example.invalid', 'hard_bounce');
select pg_temp.email_unsubscribe_ok(
  public.subscribe_request('email-unsubscribe-bounce@example.invalid', array['digest_email'], 'v1', null,
                           'fixture-confirm', 'fixture-unsubscribe') ->> 'status' = 'suppressed'
  and (select reason = 'hard_bounce' from public.suppression where email = 'email-unsubscribe-bounce@example.invalid'),
  'EU13 hard bounces still block new signup attempts');

set local role service_role;
select public.subscribe_request('email-unsubscribe@example.invalid', array['digest_email'], 'v2', null,
  'eu-104-fixture-new-confirm', 'eu-104-fixture-new-unsubscribe') ->> 'status' as reopt_request \gset eu_
select public.record_email_unsubscribe('email-unsubscribe@example.invalid', :'eu_event_at') as pending_replay \gset eu_
select public.subscribe_confirm('eu-104-fixture-new-confirm') as reopt_confirm \gset eu_
select public.record_email_unsubscribe('email-unsubscribe@example.invalid', :'eu_event_at') as confirmed_replay \gset eu_
reset role;

select pg_temp.email_unsubscribe_ok(:'eu_reopt_request' = 'pending_confirmation' and not :'eu_pending_replay'::boolean
  and :'eu_reopt_confirm' = 'active' and not :'eu_confirmed_replay'::boolean
  and exists (select from public.subscriber s join public.consent c on c.subject_id = s.id
              where s.email = 'email-unsubscribe@example.invalid' and s.status = 'active' and s.id <> :'eu_subscriber_id'
                and c.subject_type = 'subscriber' and c.purpose = 'digest_email' and c.granted and c.source = 'double_opt_in')
  and not exists (select from public.marketing_optout where email_hash = app.sha256_hex('email-unsubscribe@example.invalid')),
  'EU14 a fresh double opt-in restores the subscription and survives replays of the earlier unsubscribe');

rollback;
