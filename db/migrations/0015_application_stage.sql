-- A private note on a saved cycle. Clicks and organiser activity never set it.
-- The existing owner-only save policies and member deletion cascade apply.
alter table public.save
  add column application_stage text not null default 'considering'
  constraint save_application_stage check (application_stage in ('considering','preparing','submitted'));
comment on column public.save.application_stage is 'Personal tracker label. Never an official application record.';
notify pgrst, 'reload schema';
