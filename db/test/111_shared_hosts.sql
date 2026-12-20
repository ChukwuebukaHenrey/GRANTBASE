-- Shared-host controls, using the staff and listing fixtures in 70_prelaunch.
begin;
select t.as_owner();
\set editor '00000000-0000-0009-0000-0000000000e1'
\set admin '00000000-0000-0009-0000-0000000000a1'
\set org '00000000-0000-0111-0000-000000000001'
\set programme '00000000-0000-0111-0000-000000000002'

select t.ok(bool_and(app.is_shared_host(h) and not app.host_allowed('https://' || h || '/a', h, array[h])),
  'SH01 shared services are untrusted even with an explicit host entry')
from unnest(array[
  'paystack.shop','example.paystack.shop','checkout.paystack.com','checkout.flutterwave.com',
  'selar.co','example.selar.co','tally.so','www.tally.so','surveymonkey.com','forms.app','example.forms.app',
  'forms.google.com','forms.cloud.microsoft','script.google.com','colab.research.google.com',
  'lookerstudio.google.com','sway.office.com','notion.so','canva.com','calendly.com','tumblr.com',
  'example.tumblr.com','about.me','gofundme.com','chng.it','padlet.com','scribd.com','wa.link',
  'gitlab.io','example.gitlab.io','onrender.com','example.onrender.com',
  'storage.googleapis.com','example.storage.googleapis.com','s3.amazonaws.com',
  'example.s3.amazonaws.com','example.s3.eu-west-1.amazonaws.com','example.s3.dualstack.us-east-2.amazonaws.com',
  'docs.google.com','sites.google.com','example.github.io'
]) h;
select t.ok(bool_and(app.host_allowed('https://' || h || '/awards', h, '{}')),
  'SH02 unrelated official sites and similar domain names retain normal review')
from unnest(array['developers.google.com','learn.microsoft.com','office.com','aws.amazon.com',
  'docs.aws.amazon.com','mygitlab.io','tally.so.example.org','example.edu.ng','paystack.com','flutterwave.com']) h;
select t.ok(bool_and(not app.host_allowed('https://' || h || path, h, '{}')),
  'SH03 merchant paths need exact approval on mixed-use sites')
from unnest(array['paystack.com','www.paystack.com','flutterwave.com','www.flutterwave.com']) h
cross join unnest(array['/pay','/pay/form','/store/a','/buy/item','/donate/campaign','/a/../%70ay/award']) path;
select t.ok(app.host_allowed('https://www.paystack.com/foundation?next=/pay/a', 'paystack.com', '{}')
  and app.host_allowed('https://flutterwave.com/payments', 'flutterwave.com', '{}')
  and app.host_allowed('https://university.edu.ng/pay/scholarships', 'university.edu.ng', '{}'),
  'SH04 matching uses both the provider and the merchant path boundary');

select t.as_user('authenticated', :'admin');
select t.refused($q$insert into public.organisation(name, official_domain) values ('Form host', 'tally.so')$q$,
  'GB060', 'SH05 a form platform cannot become a trusted organisation domain');
select t.refused($q$insert into public.organisation(name, official_domain, allowed_subdomains)
  values ('Hosted apps', 'google.com', '{script.google.com}')$q$,
  'GB061', 'SH06 an admin cannot grant blanket trust to hosted scripts');
insert into public.organisation(id, name, official_domain) values (:'org', 'Payment foundation', 'paystack.com');
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url)
values (:'programme', 'shared-host-review', :'org', 'Student research award', 'scholarship', '{engineering}',
        'This award supports student research projects in engineering and infrastructure.', 'https://paystack.com/foundation');
select t.as_user('authenticated', :'editor');
select t.mk9(2611, :'programme', 'https://paystack.com/pay/award', 0, 'https://paystack.com/foundation');
update public.cycle set official_url = 'https://paystack.com/foundation' where id = t.c9(2611);
select t.refused('select public.publish_cycle(t.c9(2611))', 'GB031',
  'SH07 a payment link on the verified company website still needs an admin');
select t.as_user('authenticated', :'admin');
select t.works('select public.publish_cycle(t.c9(2611))', 'SH08 an admin can approve the exact payment link');
select t.as_owner();
select t.ok((select offdomain_url = 'https://paystack.com/pay/award' and risk_score >= 25
             from public.publication_version where cycle_id = t.c9(2611)),
  'SH09 the approval is specific to the destination and carries the external-link risk');
select t.ok((select (r ->> 'allowed')::boolean and r ->> 'outcome' = 'interstitial'
             from public.go_resolve(t.c9(2611), null, 'sh10', 'browser', false, 'web') r),
  'SH10 reviewed destinations remain reachable with the existing safety notice');
select t.ok((select (r ->> 'allowed')::boolean and r -> 'allowed_domains' ? 'docs.google.com'
             from public.go_resolve(t.c9(2), null, 'sh11', 'browser', false, 'web') r),
  'SH11 previous exact form approvals remain effective');
select t.as_user('authenticated', :'editor');
update public.cycle set apply_url = 'https://paystack.com/pay/another-award' where id = t.c9(2611);
select t.refused('select public.publish_cycle(t.c9(2611))', 'GB031', 'SH12 no approval transfers to another payment page');
update public.cycle set apply_url = 'https://paystack.com/foundation' where id = t.c9(2611);
update public.cycle_evidence set url = 'https://paystack.com/pay/award' where cycle_id = t.c9(2611);
select t.refused('select public.publish_cycle(t.c9(2611))', 'GB062', 'SH13 evidence on a merchant page needs separate review');
update public.cycle_evidence set url = 'https://paystack.com/foundation' where cycle_id = t.c9(2611);
select t.works('select public.publish_cycle(t.c9(2611))', 'SH14 the official foundation page remains directly publishable');
rollback;
