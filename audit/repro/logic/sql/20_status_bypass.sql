-- LOG-02 an editor lifts a quarantine or a withdrawal without an admin
-- Spec docs/02 publishing rules: "Not withdrawn/archived -> GB022, override: admin via reinstate_cycle first";
-- "Not quarantined by reports -> GB032, override: admin". docs/02 core idea 3: status changes only through functions.
select r.mk(20, now() + interval '30 days'); select r.mk(21, now() + interval '30 days');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select public.publish_cycle(r.c(20)); select public.publish_cycle(r.c(21));
select public.withdraw_cycle(r.c(21), 'organiser says this call is fake');
reset role;
-- two public scam reports quarantine cycle 20 (service role path used by the Worker)
select public.submit_report(r.c(20), 'scam', 'asks for a processing fee', 'reporter-1');
select public.submit_report(r.c(20), 'scam', 'same', 'reporter-2');
select r.check('LOG-02 precondition: cycle 20 quarantined and blocked at /go',
  (select status from public.cycle where id = r.c(20)) = 'quarantined' and exists (select 1 from public.edge_blocklist where cycle_id = r.c(20)),
  (select status from public.cycle where id = r.c(20)));

select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
create temp table l02 as select
  r.try($q$update public.cycle set status = 'draft' where id = '00000000-0000-0000-0002-000000000020' returning status$q$) as step1,
  null::text as step2;
update l02 set step2 = r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000020')::text$q$);
reset role;
select r.check('LOG-02a an EDITOR must not be able to republish a quarantined cycle (GB032: admin only)',
  (select status from public.cycle where id = r.c(20)) <> 'published',
  format('editor: "%s" then "%s"; status=%s; blocklist rows=%s; go_resolve blocklisted=%s',
    (select step1 from l02), (select step2 from l02), (select status from public.cycle where id = r.c(20)),
    (select count(*) from public.edge_blocklist where cycle_id = r.c(20)),
    public.go_resolve(r.c(20), null, 'ip-l02', 'browser', false, 'web') ->> 'blocklisted'));

select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
create temp table l02b as select
  r.try($q$update public.cycle set status = 'in_review' where id = '00000000-0000-0000-0002-000000000021' returning status$q$) as step1,
  null::text as step2;
update l02b set step2 = r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000021')::text$q$);
reset role;
select r.check('LOG-02b an EDITOR must not be able to republish a withdrawn cycle (GB022: admin reinstate first)',
  not exists (select 1 from public.v_public_cycle where cycle_id = r.c(21)),
  format('editor: "%s" then "%s"; public view status=%s (blocklist kept: %s, so /go 410s while the site lists it as open)',
    (select step1 from l02b), (select step2 from l02b), (select status from public.v_public_cycle where cycle_id = r.c(21)),
    exists (select 1 from public.edge_blocklist where cycle_id = r.c(21))));
