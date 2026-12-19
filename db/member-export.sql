-- Operator tool. Load in a private session as the member table owner.
-- No migration, permanent objects or API endpoint. See docs/09-operations.md.
create or replace function pg_temp.member_export(p_member uuid)
returns jsonb language plpgsql stable strict security invoker
set search_path = pg_catalog, pg_temp set timezone = 'UTC' as $$
declare result jsonb;
begin
  if current_user is distinct from (
    select pg_get_userbyid(relowner) from pg_class where oid = 'public.member'::regclass
  ) then
    raise exception 'Member table owner required' using errcode = '42501';
  end if;
  -- Only direct UUID links. An email match alone does not prove who submitted a form.
  -- Project individual fields so future columns, auth metadata and internal notes stay private.
  select jsonb_build_object(
    'exported_at', statement_timestamp(),
    'account', jsonb_build_object('id', m.id, 'email', u.email, 'is_adult', m.is_adult,
      'created_at', m.created_at, 'email_confirmed_at', u.email_confirmed_at),
    'profile', (select jsonb_build_object('citizenship', p.citizenship,
      'residence_country', p.residence_country, 'state_of_origin', p.state_of_origin,
      'highest_credential', p.highest_credential, 'enrolment_status', p.enrolment_status,
      'level', p.level, 'field_of_study', p.field_of_study, 'interests', p.interests,
      'date_of_birth', p.date_of_birth, 'birth_year', p.birth_year, 'updated_at', p.updated_at)
      from public.profile p where p.member_id = m.id),
    'saves', coalesce((select jsonb_agg(jsonb_build_object('cycle_id', s.cycle_id,
      'programme', v.doc ->> 'programme_name', 'saved_at', s.created_at,
      'application_stage', s.application_stage, 'remind_days', s.remind_days)
      order by s.created_at, s.cycle_id) from public.save s
      left join public.v_public_cycle v on v.cycle_id = s.cycle_id
      where s.member_id = m.id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose,
      'granted', c.granted, 'text_version', c.text_version, 'at', c.at) order by c.at, c.id)
      from public.consent c where c.subject_type = 'member' and c.subject_id = m.id), '[]'::jsonb),
    'calendar_links', coalesce((select jsonb_agg(jsonb_build_object('created_at', t.created_at,
      'revoked_at', t.revoked_at) order by t.created_at, t.id)
      from public.calendar_token t where t.member_id = m.id), '[]'::jsonb),
    'notifications', coalesce((select jsonb_agg(jsonb_build_object('channel', o.channel,
      'template', o.template, 'status', o.status, 'created_at', o.created_at, 'sent_at', o.sent_at)
      order by o.created_at, o.id) from public.outbox o where o.member_id = m.id), '[]'::jsonb),
    'application_links', coalesce((select jsonb_agg(jsonb_build_object('cycle_id', c.cycle_id,
      'channel', c.channel, 'outcome', c.outcome, 'at', c.at) order by c.at, c.id)
      from public.click c where c.member_id = m.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('name', e.name, 'at', e.at) order by e.at, e.id)
      from public.event e where e.member_id = m.id), '[]'::jsonb)
  ) into result
  from public.member m join auth.users u on u.id = m.id
  where m.id = p_member and m.deleted_at is null and u.email_confirmed_at is not null
    and nullif(trim(u.email), '') is not null;
  return result;
end $$;
revoke all on function pg_temp.member_export(uuid) from public, anon, authenticated, service_role;
