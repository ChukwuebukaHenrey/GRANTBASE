-- Usage collection and admin reporting boundary. Run after normal migrations and fixtures.
begin;
reset role;
select set_config('request.jwt.claims','',true);

-- App roles cannot inspect or mutate the private aggregate table.
select t.ok(not has_table_privilege('anon','app.usage_daily','select')
  and not has_table_privilege('anon','app.usage_daily','insert')
  and not has_table_privilege('anon','app.usage_daily','update')
  and not has_table_privilege('anon','app.usage_daily','delete')
  and not has_table_privilege('authenticated','app.usage_daily','select')
  and not has_table_privilege('authenticated','app.usage_daily','insert')
  and not has_table_privilege('authenticated','app.usage_daily','update')
  and not has_table_privilege('authenticated','app.usage_daily','delete'),
  'U01 usage aggregates are private to app roles');
select t.ok(has_function_privilege('service_role','public.record_usage(text,text,uuid)','execute')
  and not has_function_privilege('anon','public.record_usage(text,text,uuid)','execute')
  and not has_function_privilege('authenticated','public.record_usage(text,text,uuid)','execute'),
  'U02 usage recorder is service only');
select t.ok(has_function_privilege('authenticated','public.admin_usage(integer)','execute')
  and not has_function_privilege('anon','public.admin_usage(integer)','execute')
  and not has_function_privilege('service_role','public.admin_usage(integer)','execute'),
  'U03 usage report is available only to authenticated callers');

-- Select fixture listings by visibility so this suite does not depend on fixture IDs.
select cycle_id as public_cycle from public.v_public_cycle order by cycle_id limit 1 \gset
select id as private_cycle from public.cycle c where not exists
  (select from public.v_public_cycle p where p.cycle_id=c.id) order by id limit 1 \gset

-- Historical rows exercise range clipping and preserve the report's zero buckets.
insert into app.usage_daily(day,event,page,cycle_id,hits) values
  ((now() at time zone 'Africa/Lagos')::date-8,'view','home',null,9),
  ((now() at time zone 'Africa/Lagos')::date-8,'wa_drop_view','listing',:'public_cycle',5),
  ((now() at time zone 'Africa/Lagos')::date-31,'view','home',null,11);

set local role service_role;
select t.ok(public.record_usage('view','home',null), 'U04 home view counted');
select t.ok(public.record_usage('view','home',null), 'U04a repeated event increments its daily bucket');
select t.ok(public.record_usage('view','discover',null), 'U05 discover view counted');
select t.ok(public.record_usage('search','discover',null), 'U06 search counted');
select t.ok(public.record_usage('empty_search','discover',null), 'U07 empty search counted');
select t.ok(public.record_usage('view','listing',:'public_cycle'), 'U08 public listing view counted');
select t.ok(public.record_usage('wa_drop_view','listing',:'public_cycle'), 'U08a WhatsApp drop view counted');
select t.ok(public.record_usage('wa_deadline_view','listing',:'public_cycle'), 'U08b WhatsApp deadline view counted');
select t.ok(public.record_usage('wa_roundup_view','listing',:'public_cycle'), 'U08c WhatsApp roundup view counted');
select t.ok(public.record_usage('wa_drop_view','listing',:'public_cycle'), 'U08d repeated WhatsApp view counted');
select t.ok(public.record_usage('apply','listing',:'public_cycle'), 'U09 public listing apply counted');
select t.ok(not public.record_usage('unknown','home',null)
  and not public.record_usage('apply','discover',null)
  and not public.record_usage('view','home',:'public_cycle')
  and not public.record_usage('view','listing',null)
  and not public.record_usage(null,'home',null)
  and not public.record_usage('view',null,null),
  'U10 unknown events and invalid page/cycle combinations are ignored');
select t.ok(not public.record_usage('wa_drop_view','home',null)
  and not public.record_usage('wa_deadline_view','discover',null)
  and not public.record_usage('wa_roundup_view','listing',null)
  and not public.record_usage('wa_unknown_view','listing',:'public_cycle'),
  'U10a WhatsApp categories are bounded to public listings');
select t.ok(not public.record_usage('view','listing',:'private_cycle'),
  'U11 private listing is not counted');
select t.ok(not public.record_usage('wa_deadline_view','listing',:'private_cycle'),
  'U11c WhatsApp views of a private listing are not counted');
reset role;

select t.ok(not exists(select 1 from app.usage_daily where day < (now() at time zone 'Africa/Lagos')::date - 29),
  'U11a old counters removed when accepting new activity');
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000e1');
select t.expect_publish_error('select public.admin_usage(1)','GB020','U11b editor cannot read usage','42501');
reset role;

select t.as_user('authenticated','00000000-0000-0000-0000-0000000000b1');
select t.expect_publish_error('select public.admin_usage(7)','GB020','U12 member cannot read usage','42501');
reset role;

-- Admin output has complete local-day buckets, stable ordering and correct event totals.
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select t.ok((public.admin_usage(7)->'days'->-1->>'day') = to_char((now() at time zone 'Africa/Lagos')::date,'YYYY-MM-DD'),
  'U13 last usage day is today in WAT');
select t.ok(jsonb_array_length(public.admin_usage(7)->'days')=7
  and (public.admin_usage(7)->'days'->0->>'day') = to_char(((now() at time zone 'Africa/Lagos')::date-6),'YYYY-MM-DD'),
  'U14 usage report returns every requested day earliest first');
select t.ok((public.admin_usage(7)->'days'->-1->>'views')::int=8
  and (public.admin_usage(7)->'days'->-1->>'whatsapp')::int=4
  and (public.admin_usage(7)->'days'->-1->>'searches')::int=2
  and (public.admin_usage(7)->'days'->-1->>'empty_searches')::int=1
  and (public.admin_usage(7)->'days'->-1->>'applies')::int=1,
  'U15 views include WhatsApp exactly once alongside separate search and apply totals');
select t.ok((public.admin_usage(7)->'pages' @> jsonb_build_array(jsonb_build_object('page','discover','views',1)))
  and (public.admin_usage(7)->'pages' @> jsonb_build_array(jsonb_build_object('page','home','views',2)))
  and (public.admin_usage(7)->'pages' @> jsonb_build_array(jsonb_build_object('page','listing','views',5))),
  'U16 page totals count each WhatsApp view once');
select t.ok(public.admin_usage(7)->'listings' @> jsonb_build_array(
  jsonb_build_object('cycle_id',:'public_cycle','views',5,'applies',1)),
  'U17 listing totals count each WhatsApp view once');
select t.ok(jsonb_typeof(public.admin_usage(7)->'saves')='number'
  and jsonb_typeof(public.admin_usage(7)->'signups')='number',
  'U18 saves and signups totals are present');
do $$
begin
  begin perform public.admin_usage(0); raise exception 'accepted invalid range 0';
  exception when sqlstate '22023' then null; end;
  begin perform public.admin_usage(2); raise exception 'accepted invalid range 2';
  exception when sqlstate '22023' then null; end;
  begin perform public.admin_usage(31); raise exception 'accepted invalid range 31';
  exception when sqlstate '22023' then null; end;
  raise notice 'ok - U19-U21 unsupported usage ranges raise 22023';
end $$;
select t.ok(jsonb_array_length(public.admin_usage(1)->'days')=1
  and jsonb_array_length(public.admin_usage(30)->'days')=30,
  'U22 supported one and thirty day ranges accepted');
select t.ok((public.admin_usage(7)->'pages' @> jsonb_build_array(jsonb_build_object('page','home','views',2)))
  and (public.admin_usage(30)->'pages' @> jsonb_build_array(jsonb_build_object('page','home','views',11))),
  'U23 report excludes rows outside the requested window');
select t.ok(public.admin_usage(7)->'days'->0 @> '{"views":0,"whatsapp":0}'
  and public.admin_usage(30)->'days'->21 @> '{"views":14,"whatsapp":5}',
  'U24 report returns zero WhatsApp views on quiet days and includes historical referrals only in range');

select t.ok((public.admin_usage(7)->'days'->-1->>'listing_opens')::int=5
  and (public.admin_usage(7)->'days'->0->>'listing_opens')::int=0
  and (public.admin_usage(30)->'days'->21->>'listing_opens')::int=5
  and not exists(select from jsonb_array_elements(public.admin_usage(30)->'days') d
    where d - array['day','views','whatsapp','listing_opens','searches','empty_searches','applies'] <> '{}'::jsonb),
  'U25 daily opens include four WhatsApp referrals once, separate apply clicks, and no private fields');
rollback;
