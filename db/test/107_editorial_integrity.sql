-- Reuse the editors, approved subdomain, neutral award and reviewed programme
-- from 70_prelaunch.sql. Keep each scenario independent and roll back all writes.
begin;
select t.as_owner();
\set author '00000000-0000-0009-0000-0000000000e1'
\set reviewer '00000000-0000-0009-0000-0000000000e2'
\set admin '00000000-0000-0009-0000-0000000000a1'
\set organisation '00000000-0000-0009-0000-00000000000a'
\set low '00000000-0000-0009-0000-0000000000f2'
\set medium '00000000-0000-0009-0000-0000000000f5'

select t.mk9(2201, :'medium', 'https://prelaunch.org/independent-review', 30);
select t.mk9(2202, :'medium', 'https://prelaunch.org/following-year', 30);
select t.mk9(2203, :'low', 'https://prelaunch.org/summer-award', 0);
savepoint baseline;

select t.as_user('authenticated', :'author');
update public.organisation set name = 'Prelaunch Trust for Student Research' where id = :'organisation';
select t.works('select public.publish_cycle(t.c9(2203))', 'EI01 ordinary low-risk publication remains available');
select t.refused('select public.publish_cycle(t.c9(2201))', 'GB034',
  'EI02 a self-approved organisation name requires an independent review on a medium-risk cycle');
select t.as_user('authenticated', :'reviewer');
select t.works('select public.publish_cycle(t.c9(2201))', 'EI03 an independent editor can review the organisation name');
select t.as_user('authenticated', :'author');
select t.works('select public.publish_cycle(t.c9(2202))', 'EI04 an independently approved name can be reused');
rollback to baseline;

select t.as_user('authenticated', :'author');
update public.programme set summary = 'This programme supports students developing independent engineering projects.'
 where id in (:'low', :'medium');
select t.works('select public.publish_cycle(t.c9(2203))', 'EI05 low-risk programme text may be published by its author');
update public.cycle set programme_id = :'medium' where id = t.c9(2203);
select t.refused('select public.publish_cycle(t.c9(2201))', 'GB034',
  'EI06 moving a listing cannot turn self-approved programme text into independent approval');
select t.as_user('authenticated', :'admin');
select t.works('select public.publish_cycle(t.c9(2201))', 'EI07 an admin can approve the programme summary');
select t.as_user('authenticated', :'author');
select t.works('select public.publish_cycle(t.c9(2202))', 'EI08 an independently approved summary can be reused');
rollback to baseline;

-- An approved intake can later be reassigned. Its former programme
-- keeps the independent approval, the new programme does not inherit it.
select t.as_user('authenticated', :'author');
update public.programme set summary = 'Independent research support for engineering students working on field projects.'
 where id in (:'low', :'medium');
select t.as_user('authenticated', :'reviewer');
select public.publish_cycle(t.c9(2201));
update public.cycle set programme_id = :'low' where id = t.c9(2201);
select t.as_owner();
select t.ok(not app.authored_unapproved(t.c9(2202), :'author'),
            'EI14 moving an approved intake preserves approval for its original programme');
select t.ok(app.authored_unapproved(t.c9(2203), :'author'),
            'EI15 moving an approved intake never transfers approval to a different programme');
rollback to baseline;

-- Changing a programme's organisation is a supported draft edit (0016).
select t.as_user('authenticated', :'author');
update public.organisation set name = 'Student Research Collaboration Award' where id = :'organisation';
select t.as_user('authenticated', :'reviewer');
select public.publish_cycle(t.c9(2203));
update public.programme set org_id = null where id = :'low';
select t.as_user('authenticated', :'author');
select t.works('select public.publish_cycle(t.c9(2201))',
  'EI16 a programme changing organisers preserves independent review of the original organisation');
rollback to baseline;

select t.mk9(2210, :'medium', 'https://apply.prelaunch.org/review', 30);
select t.as_user('authenticated', :'author');
do $$
declare
  u text;
  n int := 2210;
begin
  foreach u in array array[
    'apply.prelaunch.org/./review', 'apply.prelaunch.org/award/../review',
    'apply.prelaunch.org/%72eview', 'apply.prelaunch.org//review',
    'apply.prelaunch.org/review/index.html', 'apply.prelaunch.org/review;jsessionid=1',
    'apply.prelaunch.org/award/%2e%2E/%52eview?year=2027#details',
    'prelaunch.org/review', 'www.prelaunch.org/Review/'
  ] loop
    n := n + 1;
    perform t.mk9(n, '00000000-0000-0009-0000-0000000000f2', 'https://' || u, 0);
    perform t.refused(format('select public.publish_cycle(t.c9(%s))', n), 'GB034',
                      'EI09 equivalent destination still needs another editor: ' || u);
  end loop;
end $$;
select t.as_user('authenticated', :'reviewer');
select t.works('select public.publish_cycle(t.c9(2218))', 'EI10 a second editor can approve the equivalent destination');
select t.as_owner();
select t.ok((select risk_score = 30 from public.publication_version where cycle_id = t.c9(2218)),
            'EI11 the approved version carries the original score');
select t.mk9(2220, :'low', 'https://apply.prelaunch.org/independent-review', 0);
select t.mk9(2221, :'low', 'https://apply.prelaunch.org/review-other', 0);
select t.mk9(2222, :'low', 'https://other.prelaunch.org/review', 0);
select t.ok(app.risk_floor(t.c9(2220)) = 30 and app.risk_floor(t.c9(2221)) = 0
            and app.risk_floor(t.c9(2222)) = 25,
            'EI12 reverse host matching works, while unrelated paths and unlisted hosts keep their own risk');
select t.ok(app.link_key('https://prelaunch.org/review%2Fcase') <> app.link_key('https://prelaunch.org/review/case')
            and app.link_key('https://prelaunch.org/a//../review') = 'prelaunch.org/a/review'
            and app.url_exact('https://prelaunch.org/%72eview') <> app.url_exact('https://prelaunch.org/review'),
            'EI13 reserved separators and exact link approval remain distinct from risk matching');
rollback;
