create or replace function app.admin_usage(p_days integer) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  today date := (now() at time zone 'Africa/Lagos')::date;
  first_day date;
  since_at timestamptz;
begin
  if not app.is_admin() then raise exception 'GB020 admin only' using errcode='42501'; end if;
  if p_days is null or p_days not in (1,7,30) then
    raise exception 'Expected 1, 7 or 30 days' using errcode='22023';
  end if;
  first_day := today - (p_days - 1);
  since_at := first_day::timestamp at time zone 'Africa/Lagos';
  return (
    with activity as materialized (
      select day,event,page,cycle_id,hits,
        event in ('wa_drop_view','wa_deadline_view','wa_roundup_view') as is_whatsapp
      from app.usage_daily where day between first_day and today
    ), daily as (
      select first_day+i as day,
        coalesce(sum(hits) filter(where event='view' or is_whatsapp),0) as views,
        coalesce(sum(hits) filter(where page='listing' and (event='view' or is_whatsapp)),0) as listing_opens,
        coalesce(sum(hits) filter(where is_whatsapp),0) as whatsapp,
        coalesce(sum(hits) filter(where event in ('search','empty_search')),0) as searches,
        coalesce(sum(hits) filter(where event='empty_search'),0) as empty_searches,
        coalesce(sum(hits) filter(where event='apply'),0) as applies
      from generate_series(0,p_days-1) i left join activity a on a.day=first_day+i
      group by i
    ), pages as (
      select page,sum(hits) as views from activity where event='view' or is_whatsapp group by page
    ), popular as (
      select cycle_id,coalesce(sum(hits) filter(where event='view' or is_whatsapp),0) as views,
        coalesce(sum(hits) filter(where event='apply'),0) as applies
      from activity where cycle_id is not null group by cycle_id
      order by views desc, applies desc, cycle_id limit 10
    ), listings as (
      select p.*,coalesce(v.doc->>'programme_name','No longer public') as title,
        v.doc->>'label' as label
      from popular p left join public.v_public_cycle v on v.cycle_id=p.cycle_id
    )
    select jsonb_build_object(
      'days',(select jsonb_agg(d order by d.day) from daily d),
      'pages',coalesce((select jsonb_agg(p order by p.views desc,p.page) from pages p),'[]'),
      'listings',coalesce((select jsonb_agg(l order by l.views desc,l.applies desc,l.cycle_id) from listings l),'[]'),
      'saves',(select count(*) from public.save where created_at between since_at and now()),
      'signups',(select count(*) from public.member where created_at between since_at and now() and deleted_at is null)
    )
  );
end $$;
