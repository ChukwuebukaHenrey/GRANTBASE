-- Guarded staging only. Retain aggregate performance evidence, never URL parameters or user data.
do $$ begin if to_regclass('app.dispatch_ticket') is null or to_regprocedure('public.staging_destination(uuid)') is null then raise exception 'GrantBase staging only'; end if; end $$;
create table if not exists public.staging_link_qa_sample (
 started_ms bigint primary key check(started_ms>0),
 sample jsonb not null check(jsonb_typeof(sample)='object' and octet_length(sample::text)<21000),
 recorded_at timestamptz not null default now()
);
alter table public.staging_link_qa_sample enable row level security;
revoke all on public.staging_link_qa_sample from public, anon, authenticated, service_role;
grant insert(started_ms,sample) on public.staging_link_qa_sample to service_role;
notify pgrst,'reload schema';
