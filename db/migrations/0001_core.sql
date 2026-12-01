-- Grantbase core schema (MVP). Target: Supabase Postgres 15+.
-- Naming: snake_case; all timestamps timestamptz; money in integer kobo-free naira (NGN, whole units).
-- Reference spec: docs/02-database.md

create schema if not exists app;          -- private helpers (not exposed through the API)

create or replace function app.all_iso2(a text[]) returns boolean language sql immutable as $$
  select coalesce(bool_and(x ~ '^[A-Z]{2}$'), true) from unnest(a) as x $$;

-- ---------------------------------------------------------------- taxonomy
create table public.discipline (
  code text primary key check (code ~ '^[a-z0-9_]+$'),
  label text not null, parent text references public.discipline(code), sort int not null default 100);
create table public.opp_type (
  code text primary key check (code ~ '^[a-z0-9_]+$'), label text not null, sort int not null default 100);
create table public.study_level (
  code text primary key, label text not null, sort int not null);
create table public.ng_state (
  code text primary key check (code ~ '^[A-Z]{2}$'), name text not null, zone text not null);

-- ---------------------------------------------------------------- staff and members
create table public.staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('editor','admin')),
  added_at timestamptz not null default now());

create table public.member (
  id uuid primary key references auth.users(id) on delete cascade,
  is_adult boolean not null check (is_adult),                  -- accounts are 18+ only (docs/04-auth.md)
  created_at timestamptz not null default now(),
  deleted_at timestamptz);

create table public.profile (                                   -- optional; used by eligibility after G0
  member_id uuid primary key references public.member(id) on delete cascade,
  citizenship text[] check (app.all_iso2(citizenship)),
  residence_country text check (residence_country ~ '^[A-Z]{2}$'),
  state_of_origin text references public.ng_state(code),
  highest_credential text, enrolment_status text, level text references public.study_level(code),
  field_of_study text[], interests text[], grade jsonb, date_of_birth date, birth_year int,
  updated_at timestamptz not null default now());

-- ---------------------------------------------------------------- catalogue
create table public.organisation (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  official_domain text check (official_domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  verified_at timestamptz, verified_by uuid references auth.users(id),
  created_at timestamptz not null default now());

create table public.programme (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),       -- stable URL /p/{slug}
  org_id uuid references public.organisation(id),
  name text not null check (length(name) between 3 and 160),
  type text not null references public.opp_type(code),
  disciplines text[] not null check (cardinality(disciplines) between 1 and 5),
  summary text not null check (length(summary) between 40 and 600),          -- written by Grantbase, never copied
  recurring text not null default 'unknown' check (recurring in ('annual','biannual','rolling','one_off','unknown')),
  origin_country text check (origin_country ~ '^[A-Z]{2}$'),
  official_home_url text not null check (official_home_url ~ '^https://'),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());

create table public.cycle (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.programme(id) on delete restrict,
  label text not null,                                        -- '2027 intake'; one-offs use 'single'
  opens_at timestamptz, opens_confirmed boolean not null default false,
  deadline_at timestamptz, deadline_tz text not null default 'Africa/Lagos', rolling boolean not null default false,
  benefit text, funding_level text not null default 'unknown' check (funding_level in ('full','partial','none','unknown')),
  fee_required boolean not null default false, fee_note text,
  eligible_nationalities text[] not null default '{}' check (app.all_iso2(eligible_nationalities)),
  eligible_residence text[] not null default '{}' check (app.all_iso2(eligible_residence)),
  eligible_states text[] not null default '{}' check (app.all_iso2(eligible_states)),   -- NG state codes (ng_state)
  levels text[] not null default '{}',
  participation_mode text not null default 'unknown' check (participation_mode in ('remote','in_person','hybrid','unknown')),
  participation_location text,
  distribution_markets text[] not null default '{}',
  official_url text not null check (official_url ~ '^https://'),
  apply_url text check (apply_url ~ '^https://'),
  allowed_domains text[] not null default '{}',               -- hosts /go may redirect to (see app.host_allowed)
  status text not null default 'draft' check (status in ('draft','in_review','published','closed','withdrawn','quarantined','archived')),
  completeness text not null default 'partial' check (completeness in ('complete','partial','none')),
  risk_score int not null default 0 check (risk_score between 0 and 200),
  last_checked_at timestamptz, last_checked_by uuid references auth.users(id),
  content_hash text, published_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (programme_id, label),
  check (rolling or deadline_at is not null or status in ('draft','in_review','quarantined')),
  check (not (opens_confirmed and opens_at is null)));
-- NOTE (ADR-15): there is deliberately no 'sponsored' column on cycle. Paid promotion lives in placement only.
create index cycle_public_idx on public.cycle (status, deadline_at);
create index cycle_programme_idx on public.cycle (programme_id);

create table public.cycle_evidence (
  id bigserial primary key,
  cycle_id uuid not null references public.cycle(id) on delete cascade,
  field text not null,                                  -- e.g. 'deadline', 'eligibility.citizenship'
  url text not null check (url ~ '^https://'),
  quote text not null check (length(quote) between 1 and 400),
  retrieved_at timestamptz not null default now(),
  added_by uuid references auth.users(id));

create table public.eligibility_spec (                  -- used after G0 (verdicts); facts live on cycle
  cycle_id uuid primary key references public.cycle(id) on delete cascade,
  rule jsonb not null, source_conflict boolean not null default false,
  encoded_by uuid references auth.users(id), second_encoded_by uuid references auth.users(id),
  verified boolean not null default false, version int not null default 1,
  updated_at timestamptz not null default now());

create table public.publication_version (
  id bigserial primary key,
  cycle_id uuid not null references public.cycle(id) on delete cascade,
  snapshot jsonb not null, snapshot_hash text not null,
  approved_by uuid not null references auth.users(id), approved_at timestamptz not null default now(),
  build_id text,
  build_status text not null default 'pending' check (build_status in ('pending','building','failed','live','superseded')),
  verified_live_at timestamptz, last_error text);
create index pubver_cycle_idx on public.publication_version (cycle_id, id desc);

create table public.edge_blocklist (
  cycle_id uuid primary key references public.cycle(id) on delete cascade,
  reason text not null, added_by uuid, added_at timestamptz not null default now());

create table public.report (
  id bigserial primary key,
  cycle_id uuid not null references public.cycle(id) on delete cascade,
  field text not null check (field in ('deadline','link','eligibility','scam','other')),
  note text check (length(note) <= 1000),
  reporter_hash text not null,
  status text not null default 'open' check (status in ('open','confirmed','dismissed')),
  created_at timestamptz not null default now(), resolved_by uuid, resolved_at timestamptz);

create table public.submission (
  id bigserial primary key,
  kind text not null check (kind in ('organiser','ambassador','public')),
  org_name text not null, official_url text not null check (official_url ~ '^https://'),
  contact_email text not null check (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  title text not null, deadline_text text, notes text check (length(notes) <= 2000),
  status text not null default 'new' check (status in ('new','in_review','converted','rejected')),
  created_at timestamptz not null default now());

-- ---------------------------------------------------------------- workspace
create table public.save (
  member_id uuid not null references public.member(id) on delete cascade,
  cycle_id uuid not null references public.cycle(id) on delete cascade,
  remind_days int[] not null default '{7,2}' check (remind_days <@ array[30,14,7,3,2,1]),
  created_at timestamptz not null default now(),
  primary key (member_id, cycle_id));

create table public.calendar_token (
  id bigserial primary key,
  member_id uuid not null references public.member(id) on delete cascade,
  token_hash text not null unique,                 -- sha256 of the token; the raw token is shown once
  created_at timestamptz not null default now(), revoked_at timestamptz);

-- ---------------------------------------------------------------- distribution and consent
create table public.subscriber (                    -- email list; no account needed
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status text not null default 'pending' check (status in ('pending','active','unsubscribed','suppressed')),
  confirm_token_hash text, unsubscribe_token_hash text not null,
  created_at timestamptz not null default now(), confirmed_at timestamptz);

create table public.consent (
  id bigserial primary key,
  subject_type text not null check (subject_type in ('member','subscriber')),
  subject_id uuid not null,
  purpose text not null check (purpose in ('digest_email','reminder_email','telegram','profile_matching','marketing_partner')),
  granted boolean not null, text_version text not null, source text not null,
  ip_hash text, at timestamptz not null default now());
create index consent_subject_idx on public.consent (subject_type, subject_id, purpose, at desc);

create table public.suppression (
  email text primary key, reason text not null check (reason in ('hard_bounce','complaint','manual')),
  at timestamptz not null default now());

create table public.outbox (
  id bigserial primary key,
  channel text not null check (channel in ('email','telegram','build')),
  priority text not null check (priority in ('P0','P1','P2','P3','P4')),
  recipient text,                                    -- email address or telegram chat id; null for build jobs
  member_id uuid, template text not null, payload jsonb not null default '{}'::jsonb,
  dedupe_key text not null unique,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','dead','skipped')),
  attempts int not null default 0, next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz, sent_at timestamptz, last_error text,
  created_at timestamptz not null default now());
create index outbox_ready_idx on public.outbox (status, channel, priority, next_attempt_at);

create table public.quota_counter (
  key text not null, period_start date not null, used int not null default 0, cap int not null check (cap >= 0),
  primary key (key, period_start), check (used <= cap));

-- ---------------------------------------------------------------- measurement
create table public.click (
  id bigserial primary key,
  cycle_id uuid not null, token text, channel text, placement_id bigint,
  member_id uuid,                                   -- nulled after 90 days (retention job)
  ip_hash text, user_agent_class text, is_filtered boolean not null default false, filter_reason text,
  at timestamptz not null default now());
create index click_cycle_idx on public.click (cycle_id, at);

create table public.event (
  id bigserial primary key, name text not null check (name ~ '^[a-z_]+$'),
  visitor_ref text, member_id uuid, props jsonb not null default '{}'::jsonb, at timestamptz not null default now());

-- ---------------------------------------------------------------- commercial (separate from catalogue: ADR-15)
create table public.enquiry (
  id bigserial primary key, org_name text not null, contact_name text not null,
  contact_email text not null check (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  product text not null check (product in ('featured_event','sponsored_listing','newsletter_slot','board','other')),
  message text check (length(message) <= 2000), status text not null default 'new',
  created_at timestamptz not null default now());

create table public.campaign (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organisation(id), product text not null, price_ngn int not null check (price_ngn >= 0),
  paid_reference text unique, status text not null default 'draft' check (status in ('draft','awaiting_payment','active','ended','cancelled')),
  starts_on date, ends_on date, report_token_hash text unique, created_at timestamptz not null default now());

create table public.placement (
  id bigserial primary key,
  campaign_id uuid not null references public.campaign(id) on delete cascade,
  cycle_id uuid not null references public.cycle(id),
  slot text not null check (slot in ('home_featured','browse_inline','digest_slot','channel_post')),
  starts_at timestamptz not null, ends_at timestamptz not null, label text not null default 'Sponsored',
  check (ends_at > starts_at));

create table public.payment (
  id bigserial primary key, provider text not null default 'paystack', reference text not null unique,
  campaign_id uuid references public.campaign(id), amount_ngn int not null, raw jsonb not null,
  received_at timestamptz not null default now());

-- ---------------------------------------------------------------- audit
create table public.admin_event (
  id bigserial primary key, actor uuid, action text not null, entity text not null, entity_id text not null,
  detail jsonb not null default '{}'::jsonb, duration_ms int, at timestamptz not null default now());
