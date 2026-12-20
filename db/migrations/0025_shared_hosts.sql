-- GB-F-060. Tenant pages need review of the exact destination, even when
-- the provider runs its own student programmes. Keep the 0009 shared hosts.
-- Restrict subdomain patterns to tenant services, not their parent companies.
create or replace function app.is_shared_host(h text) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select regexp_replace(lower(coalesce(h, '')), '^www\.', '') in (
      'paystack.shop', 'checkout.paystack.com', 'checkout.flutterwave.com', 'selar.co',
      'tally.so', 'surveymonkey.com', 'forms.app', 'forms.google.com', 'forms.cloud.microsoft',
      'script.google.com', 'colab.research.google.com', 'lookerstudio.google.com', 'sway.office.com',
      'notion.so', 'canva.com', 'calendly.com', 'tumblr.com', 'about.me', 'gofundme.com',
      'chng.it', 'padlet.com', 'scribd.com', 'wa.link', 'gitlab.io', 'onrender.com', 'storage.googleapis.com',
      'docs.google.com', 'forms.gle', 'sites.google.com', 'drive.google.com', 'forms.office.com', 'forms.microsoft.com',
      'typeform.com', 'jotform.com', 'form.jotform.com', 'airtable.com', 'eventbrite.com', 'bit.ly', 'tinyurl.com',
      'linktr.ee', 'medium.com', 'facebook.com', 'm.facebook.com', 'instagram.com', 'linkedin.com', 'x.com',
      'twitter.com', 't.me', 'wa.me', 'chat.whatsapp.com', 'youtube.com', 'github.com', 'notion.site',
      -- 0009: shorteners, file shares and the static-hosting roots
      't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rb.gy', 'shorturl.at', 'tiny.cc', 'ow.ly', 'bit.do', 'lnkd.in', 'fb.me', 'msha.ke',
      'beacons.ai', 'carrd.co', 'canva.site', 'dropbox.com', '1drv.ms', 'onedrive.live.com', 'forms.zohopublic.com',
      'github.io', 'netlify.app', 'vercel.app', 'pages.dev', 'web.app', 'firebaseapp.com', 'herokuapp.com', 'glitch.me',
      'wixsite.com', 'weebly.com', 'webflow.io', 'wordpress.com', 'blogspot.com', 'substack.com', 'sharepoint.com')
    or lower(coalesce(h, '')) ~ '\.(typeform\.com|notion\.site|wordpress\.com|blogspot\.com|substack\.com|github\.io|netlify\.app|vercel\.app|pages\.dev|web\.app|firebaseapp\.com|herokuapp\.com|glitch\.me|wixsite\.com|weebly\.com|webflow\.io|carrd\.co|canva\.site|sharepoint\.com|zohopublic\.com)$'
    or lower(coalesce(h, '')) ~ '\.(paystack\.shop|selar\.co|forms\.app|tumblr\.com|gitlab\.io|onrender\.com|storage\.googleapis\.com)$'
    or lower(coalesce(h, '')) ~ '(^|\.)s3([.-](dualstack\.)?[a-z]{2}(-[a-z]+)+-[0-9]+)?\.amazonaws\.com$'
$$;

-- Payment platforms also operate first-party sites. Their merchant paths
-- require the same exact-link approval as shared hosts. Normalize only to
-- detect these paths. Neither app.url_exact nor any recorded approval changes.
create or replace function app.host_allowed(p_url text, p_org_domain text, p_allowed text[]) returns boolean
language sql immutable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(h is not null and not app.is_shared_host(h)
    and case when h in ('paystack.com','www.paystack.com','flutterwave.com','www.flutterwave.com')
             then app.link_key(p_url) !~ '^[^/]+/(pay|store|buy|donate)(/|%2f|;|$)'
             else true end
    and ((d is not null and (h = d or h = 'www.' || d or ('www.' || h) = d))
      or h = any (array(select lower(x) from unnest(coalesce(p_allowed, '{}')) x where app.valid_host(lower(x))))), false)
  from (select app.url_host(p_url) as h,
               case when app.valid_host(lower(p_org_domain)) then lower(p_org_domain) end as d) x
$$;
