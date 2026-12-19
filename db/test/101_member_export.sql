-- Synthetic, session-local. Nothing should remain after rollback.
begin;
\ir ../member-export.sql
select t.ok(to_regprocedure('public.member_export(uuid)') is null and
  not has_function_privilege('anon','pg_temp.member_export(uuid)','execute') and
  not has_function_privilege('authenticated','pg_temp.member_export(uuid)','execute') and
  not has_function_privilege('service_role','pg_temp.member_export(uuid)','execute'),
  'MX01 export is not an app RPC or available to API roles');
do $$
declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); cycle uuid; data jsonb;
begin
  insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values
    (a,'member-export@example.invalid','{"is_adult":true,"info":"PRIVATE-metadata"}',now()),
    (b,'PRIVATE-another@example.invalid','{"is_adult":true}',null);
  perform t.ok(pg_temp.member_export(null) is null and pg_temp.member_export(gen_random_uuid()) is null
     and pg_temp.member_export(b) is null, 'MX02 unknown and unconfirmed identities return nothing');
  data := pg_temp.member_export(a);
  perform t.ok(data #>> '{account,id}' = a::text and data #>> '{account,email}' = 'member-export@example.invalid'
     and data -> 'saves' = '[]' and data -> 'profile' = 'null', 'MX03 verified empty account is well formed');
  select cycle_id into strict cycle from public.v_public_cycle where status = 'published' limit 1;
  insert into public.save(member_id,cycle_id,application_stage) values (a,cycle,'preparing'), (b,cycle,'submitted');
  insert into public.profile(member_id,birth_year,grade) values (a,1999,'{"notes":"PRIVATE-grade"}');
  insert into public.calendar_token(member_id,token_hash) values (a,'PRIVATE-calendar');
  insert into public.consent(subject_type,subject_id,purpose,granted,text_version,source,ip_hash) values
    ('member',a,'reminder_email',true,'v1','fixture','PRIVATE-network'),
    ('subscriber',a,'digest_email',true,'PRIVATE-wrong-subject','fixture',null);
  insert into public.outbox(member_id,channel,priority,recipient,template,payload,dedupe_key,last_error)
    values (a,'email','P1','PRIVATE-former@example.invalid','deadline_reminder',
            '{"token":"PRIVATE-token"}','PRIVATE-key','PRIVATE-message');
  insert into public.event(member_id,name,props,visitor_ref) values
    (a,'view','{"detail":"PRIVATE-props"}','PRIVATE-visitor'), (b,'another_event','{}',null);
  insert into public.click(member_id,cycle_id,token,ip_hash,channel) values
    (a,cycle,'PRIVATE-click','PRIVATE-network','web'), (b,cycle,null,null,'web');
  data := pg_temp.member_export(a);
  perform t.ok(data #>> '{profile,birth_year}' = '1999' and data #>> '{saves,0,application_stage}' = 'preparing'
    and data #>> '{saves,0,cycle_id}' = cycle::text and jsonb_array_length(data -> 'saves') = 1,
    'MX04 saves, tracker and profile belong to exactly one member');
  perform t.ok(jsonb_array_length(data -> 'calendar_links') = 1 and jsonb_array_length(data -> 'consents') = 1
    and jsonb_array_length(data -> 'events') = 1 and jsonb_array_length(data -> 'notifications') = 1
    and jsonb_array_length(data -> 'application_links') = 1, 'MX05 history follows member id and consent subject type');
  perform t.ok(data::text not like '%PRIVATE%' and data::text not like '%' || b::text || '%',
    'MX06 no tokens, hashes, payloads, unstructured notes or other members');
  update public.member set deleted_at = now() where id = a;
  perform t.ok(pg_temp.member_export(a) is null, 'MX07 deleted accounts return nothing');
end $$;
rollback;
select t.ok(to_regprocedure('pg_temp.member_export(uuid)') is null,'MX08 export helper disappears on rollback');
