-- Controls probed and found SOUND (each line should print "secure"). Kept so coverage is visible and re-runnable.
begin;
-- a member cannot escalate to staff, read other members' data, the consent ledger, subscribers or tokens
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000b2');
do $$ begin insert into public.staff(user_id, role) values ('00000000-0000-0000-0000-0000000000b2', 'admin');
  perform r.verdict(true, 'SOUND', 'member inserted a staff row');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND', 'member cannot insert into staff (no grant)'); end $$;
do $$ begin update public.staff set role = 'admin';
  perform r.verdict(true, 'SOUND', 'member updated staff');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND', 'member cannot update staff (no grant)'); end $$;
select r.verdict((select count(*) from public.staff) > 0, 'SOUND', 'member sees ' || (select count(*) from public.staff) || ' staff rows');
select r.verdict((select count(*) from public.save) > 0, 'SOUND', 'member B sees ' || (select count(*) from public.save) || ' of member A''s saves');
select r.verdict((select count(*) from public.member) > 1, 'SOUND', 'member sees only own member row');
select r.verdict((select count(*) from public.calendar_token where member_id <> auth.uid()) > 0, 'SOUND', 'member cannot read other calendar tokens');
do $$ begin update public.save set member_id = '00000000-0000-0000-0000-0000000000b2';
  perform r.verdict(found, 'SOUND', 'member cannot steal another member''s save rows (update touches 0 rows)');
exception when others then perform r.verdict(false, 'SOUND', 'member cannot steal saves: ' || left(sqlerrm, 60)); end $$;
do $$ begin insert into public.profile(member_id) values ('00000000-0000-0000-0000-0000000000b1');
  perform r.verdict(true, 'SOUND', 'member wrote another member''s profile');
exception when others then perform r.verdict(false, 'SOUND', 'member cannot create a profile for someone else'); end $$;
do $$ declare t text; begin
  foreach t in array array['consent','subscriber','suppression','quota_counter','event','outbox','click','report','submission','enquiry','payment','admin_event','publication_version','cycle','organisation','programme'] loop
    begin execute format('select count(*) from public.%I', t) into strict t;
      if t::int > 0 then perform r.verdict(true, 'SOUND', 'member read rows of ' || t); end if;
    exception when insufficient_privilege then null; end;
  end loop;
  perform r.verdict(false, 'SOUND', 'member reads no rows of consent/subscriber/outbox/click/catalogue internals');
end $$;
do $$ declare f text; n int := 0; begin
  foreach f in array array['go_resolve(uuid,text,text,text,boolean,text)','subscribe_request(text,text[],text,text,text,text)','record_payment(text,uuid,integer,jsonb)',
                           'outbox_claim(text,integer,integer,integer)','calendar_feed(text)','email_context(uuid)','retention_purge(timestamptz)','record_bounce(text,text)'] loop
    if has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('anon', 'public.' || f, 'execute') then n := n + 1; end if;
  end loop;
  perform r.verdict(n > 0, 'SOUND', 'service functions in schema public not executable by anon/authenticated (' || n || ' exposed)'); end $$;
do $$ begin perform public.publish_cycle('00000000-0000-0000-0000-0000000000c1'); perform r.verdict(true, 'SOUND', 'member published');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND', 'member cannot call staff functions (GB020)'); end $$;
do $$ begin perform public.reinstate_cycle('00000000-0000-0000-0000-0000000000c1', 'x'); perform r.verdict(true, 'SOUND', 'member reinstated');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND', 'member cannot reinstate (GB020)'); end $$;
reset role;
-- editor cannot do admin things
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select r.verdict((select count(*) from public.staff) > 1, 'SOUND', 'editor sees only own staff row');
select r.verdict((select count(*) from public.payment) > 0, 'SOUND', 'editor cannot read payments');
do $$ begin insert into public.campaign(product, price_ngn) values ('x', 0); perform r.verdict(true, 'SOUND', 'editor created a campaign');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND', 'editor cannot create campaigns (admin_rw)'); end $$;
do $$ begin update public.cycle set risk_score = 0 where id = '00000000-0000-0000-0000-0000000000c1' and risk_score > 0;
  update public.cycle set risk_score = 30 where id = '00000000-0000-0000-0000-0000000000c1';
  update public.cycle set risk_score = 0 where id = '00000000-0000-0000-0000-0000000000c1';
  perform r.verdict(true, 'SOUND', 'editor lowered risk');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND', 'editor cannot lower a risk score (GB033)'); end $$;
reset role;
-- anon: views expose only approved snapshot columns; no risk/approver/internal fields
select r.as_user('anon', null);
select r.verdict(exists (select 1 from public.v_public_cycle where doc ?| array['risk_score','approved_by','last_checked_by','content_hash']), 'SOUND',
                 'v_public_cycle exposes no internal columns (risk_score, approver, checker)');
select r.verdict(exists (select 1 from information_schema.columns where table_name = 'v_active_placement' and column_name in ('price_ngn','paid_reference','org_id','report_token_hash')),
                 'SOUND', 'v_active_placement exposes no campaign price/payment/report-token columns');
reset role;
-- tokens: confirmation and unsubscribe tokens stored only as SHA-256
select public.subscribe_request('s@example.test', '{digest_email}', 'v1', 'iph', 'CONFIRMTOKENxxxxxxxxxx', 'UNSUBTOKENxxxxxxxxxxxx');
select r.verdict(exists (select 1 from public.subscriber where confirm_token_hash = 'CONFIRMTOKENxxxxxxxxxx' or unsubscribe_token_hash = 'UNSUBTOKENxxxxxxxxxxxx'), 'SOUND',
                 'subscriber stores only token hashes');
-- functions pin search_path
select r.verdict(count(*) > 0, 'SOUND', 'SECURITY DEFINER functions without a pinned search_path: ' || count(*))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public','app') and p.prosecdef and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%');
rollback;
