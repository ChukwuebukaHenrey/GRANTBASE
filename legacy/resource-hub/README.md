# FUTO Resource Hub (legacy static site)

The original hand-written static page (`index.html`, `style.css`, `script.js`) that lived at the repository root before the
Grantbase engineering pack was imported on 1 Dec 2026. It is kept here unchanged for reference and for its brand assets
(`favicon_io/`, `images/`).

It is deployed on Vercel (`grantbase-one.vercel.app`) from the repository root. Once this move reaches `main`, set the Vercel
project's **Root Directory** to `legacy/resource-hub` (Framework preset: Other, no build command) if that deployment should
keep working, or retire it in favour of the Cloudflare Pages site in `apps/site`.
