-- Lock the member even on the first rotation, when no calendar row exists.
-- Otherwise overlapping RPCs can both commit a different active token.
create or replace function public.create_calendar_token(p_token text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'GB030 sign in required' using errcode = '42501'; end if;
  perform 1 from public.member where id = me for update;
  update public.calendar_token set revoked_at = now() where member_id = me and revoked_at is null;
  insert into public.calendar_token(member_id, token_hash) values (me, app.sha256_hex(p_token));
end $$;
