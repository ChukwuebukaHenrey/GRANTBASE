begin;
select t.as_owner();
select t.ok(not exists(select from unnest(array['anon','authenticated','service_role']) role_name
  where has_function_privilege(role_name,'public.telegram_review_list(text,int)','execute') is distinct from (role_name='service_role')
  or has_function_privilege(role_name,'public.refresh_telegram_review(text,uuid,text)','execute') is distinct from (role_name='service_role')),
  'RI01 only the Telegram backend can request private cards');
select app.bind_scholarship_admin(repeat('a',64),t.u8('a1'));
select t.mk8(n,now()+interval '30 days') from generate_series(14401,14411) n;
select app.prepare_cycle_review(t.c8(n))->>'id' from generate_series(14401,14411) n;
update app.cycle_review set nonce_hash=repeat('b',64) where cycle_id<>t.c8(14411);
update app.cycle_review set expires_at=now()-interval '1 hour' where cycle_id=t.c8(14410);
select id as rid from app.cycle_review where cycle_id=t.c8(14401) \gset
select t.ok(public.telegram_review_list(repeat('z',64),0)->>'status'='forbidden'
  and public.refresh_telegram_review(repeat('z',64),:'rid',repeat('c',64)) is null,
  'RI02 no cross-account reads or rotation');
select public.telegram_review_list(repeat('a',64),0) as first_page \gset
select public.telegram_review_list(repeat('a',64),8) as last_page \gset
select t.ok(:'first_page'::jsonb->>'total'='9' and jsonb_array_length(:'first_page'::jsonb->'items')=8
  and jsonb_array_length(:'last_page'::jsonb->'items')=1
  and not (:'first_page'::jsonb->'items' @> (:'last_page'::jsonb->'items'))
  and not (:'first_page'::jsonb#>'{items,0}' ?| array['nonce_hash','revision','proof','admin_id','note']),
  'RI03 exclude undelivered and expired reviews, paginate and minimize data');
select t.ok(public.refresh_telegram_review(repeat('a',64),:'rid',null)->>'id'=:'rid'
  and public.refresh_telegram_review(repeat('a',64),:'rid','bad') is null,
  'RI04 preview allowed but malformed activation denied');
select t.ok((select nonce_hash=repeat('b',64) and status='pending' from app.cycle_review where id=:'rid'),
  'RI05 a failed send leaves the previous keyboard intact');
update public.cycle set fee_note='Costs changed.' where id=t.c8(14401);
select t.ok(public.refresh_telegram_review(repeat('a',64),:'rid',repeat('c',64)) is null
  and (select bool_and(public.refresh_telegram_review(repeat('a',64),id,repeat('c',64)) is null)
    from app.cycle_review where cycle_id in (t.c8(14410),t.c8(14411))),
  'RI06 changed, expired and unsent reviews cannot be reactivated');
rollback;
