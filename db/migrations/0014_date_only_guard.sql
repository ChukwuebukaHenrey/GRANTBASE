-- Apply the past-deadline backstop to both date precisions.
create or replace function app.guard_version_deadline() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if (new.snapshot ->> 'deadline_at')::timestamptz <= now()
      or (new.snapshot ->> 'deadline_on')::date < (now() at time zone 'Africa/Lagos')::date then
    raise exception 'GB050 the deadline (%) has already passed; correct it from the official page or leave the listing closed',
      coalesce(new.snapshot ->> 'deadline_at', new.snapshot ->> 'deadline_on') using errcode = 'P0001';
  end if;
  return new;
end $$;
