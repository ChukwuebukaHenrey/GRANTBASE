begin;
set local role anon;
select t.check_link();
commit;
