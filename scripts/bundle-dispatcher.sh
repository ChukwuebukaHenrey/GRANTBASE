#!/usr/bin/env bash
# Copies the domain packages the dispatcher imports into the function folder so the Edge Function deploys
# as a self-contained bundle (Supabase only uploads files under supabase/functions/<name>).
set -euo pipefail
cd "$(dirname "$0")/.."
dest=supabase/functions/dispatcher/lib
rm -rf "$dest"; mkdir -p "$dest"
for p in distribution catalogue platform; do mkdir -p "$dest/$p"; cp -r "packages/$p/src" "$dest/$p/src"; done
cp ops/watchdog/alert-email.mjs "$dest/alert-email.mjs"
echo "bundled into $dest — now run: supabase functions deploy dispatcher --no-verify-jwt"
