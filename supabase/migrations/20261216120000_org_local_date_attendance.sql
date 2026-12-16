-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo 20261216120000 — Attendance dates follow each organization's timezone.
--
-- Until now the core log functions computed "today" as
-- (now() at time zone 'Africa/Lagos')::date for every brand, even though
-- organizations.timezone already holds each brand's zone (Lenovo Nigeria:
-- Africa/Lagos, Veda and Pink Stuff: Africa/Nairobi). Only some newer
-- booklist functions honoured it.
--
-- org_local_date() resolves an explicit organization, or the caller's own
-- organization, and falls back to Africa/Lagos when neither is known (seed,
-- service-role scripts), so existing behaviour is preserved outside a
-- signed-in brand context.
--
-- The function bodies below are the latest deployed definitions, unchanged
-- except for the date expression (re-issued because the expression is inline).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.org_local_date(p_organization_id uuid default null)
returns date
language sql
stable
security definer
set search_path = public
as $$
  select (now() at time zone coalesce(
    (select nullif(trim(o.timezone), '')
       from public.organizations o
      where o.id = coalesce(
        p_organization_id,
        (select pr.organization_id from public.profiles pr where pr.id = auth.uid())
      )),
    'Africa/Lagos'
  ))::date;
$$;

revoke all on function public.org_local_date(uuid) from public, anon;
grant execute on function public.org_local_date(uuid) to authenticated;

-- ba_brand_options (from 20260908123446_ba_assigned_brand_switching.sql)
create or replace function public.ba_brand_options()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  actor_id   uuid := auth.uid();
  lagos_date date := public.org_local_date();
  result     jsonb;
begin
  if actor_id is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(option_row order by option_row->>'organization_name'), '[]'::jsonb)
    into result
  from (
    select jsonb_build_object(
      'organization_id', o.id,
      'organization_slug', o.slug,
      'organization_name', o.name,
      'logo_url', o.logo_url,
      'role', m.role,
      'account_status', m.account_status,
      'has_code_gate', o.has_code_gate,
      'kind', o.kind,
      'assigned', (
        exists (
          select 1
          from public.brand_ambassador_assignments assignment
          join public.campaigns assigned_campaign on assigned_campaign.id = assignment.campaign_id
          where assignment.brand_ambassador_id = actor_id
            and assignment.organization_id = o.id
            and assignment.status = 'active'
            and assignment.start_date <= lagos_date
            and (assignment.end_date is null or assignment.end_date >= lagos_date)
            and assigned_campaign.status = 'active'
            and assigned_campaign.start_date <= lagos_date
            and (assigned_campaign.end_date is null or assigned_campaign.end_date >= lagos_date)
        )
        or exists (
          select 1
          from public.veda_assignments assignment
          where assignment.brand_ambassador_id = actor_id
            and assignment.organization_id = o.id
            and assignment.status = 'active'
            and assignment.start_date <= lagos_date
            and (assignment.end_date is null or assignment.end_date >= lagos_date)
        )
      )
    ) option_row
    from public.organization_memberships m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = actor_id
      and o.status = 'active'
      and exists (
        select 1
        from public.campaigns campaign
        where campaign.organization_id = o.id
          and campaign.status = 'active'
          and campaign.start_date <= lagos_date
          and (campaign.end_date is null or campaign.end_date >= lagos_date)
      )
  ) options;

  return result;
end;
$$;

-- ba_checkin (from 20260922090000_pink_stuff_counting_evaluation.sql)
create or replace function public.ba_checkin(
  p_latitude            double precision,
  p_longitude           double precision,
  p_stock_photo_path    text default null,
  p_uniform_selfie_path text default null,
  p_client_request_id   uuid default null,
  p_assignment_id       uuid default null,
  p_accuracy_metres     double precision default null,
  p_notes               text default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p          public.profiles;
  lagos_d    date;
  dow        int;
  a          record;
  dist       double precision;
  radius     int;
  prior      jsonb;
  log_id     uuid;
  v_counting boolean;
begin
  p := public.assert_active_ba();

  prior := public.try_consume_receipt(p_client_request_id, 'checkin', p);
  if prior is not null and prior->>'daily_log_id' is not null then
    return prior;
  end if;
  if prior is not null and prior->>'status' = 'pending' then
    delete from public.operation_receipts where client_request_id = p_client_request_id;
  elsif prior is not null then
    return prior;
  end if;

  lagos_d := public.org_local_date();
  dow     := extract(dow from lagos_d)::int;

  select ass.*, c.name as campaign_name, c.stock_count_model as counting,
         s.name as store_name,
         s.latitude as store_latitude, s.longitude as store_longitude,
         s.geofence_radius_metres
    into a
  from public.brand_ambassador_assignments ass
  join public.campaigns c on c.id = ass.campaign_id
  join public.stores s    on s.id = ass.store_id
  where ass.id = p_assignment_id
    and ass.brand_ambassador_id = p.id
    and ass.organization_id = p.organization_id
    and ass.status = 'active'
    and ass.start_date <= lagos_d
    and (ass.end_date is null or ass.end_date >= lagos_d);

  if a.id is null then
    raise exception 'You have no active assignment. Please contact your supervisor.';
  end if;

  if dow = ANY(a.weekly_off_day) then
    raise exception 'Today is your weekly off day';
  end if;

  perform 1 from public.daily_logs
   where brand_ambassador_id = p.id and campaign_id = a.campaign_id
     and attendance_date = lagos_d and status <> 'cancelled'
   limit 1;
  if found then
    raise exception 'You have already checked in for this campaign today.';
  end if;

  v_counting := coalesce(a.counting, false);

  -- Non-counting campaigns keep the classic two-photo check-in. Counting
  -- campaigns (Pink Stuff) require only the geofenced uniform selfie; the
  -- stock is captured as per-SKU opening counts, not a shelf photo.
  if v_counting then
    if p_uniform_selfie_path is null
       or p_uniform_selfie_path not like p.organization_id::text || '/' || p.id::text || '/%' then
      raise exception 'A uniform selfie is required at check-in';
    end if;
    if p_stock_photo_path is not null
       and p_stock_photo_path not like p.organization_id::text || '/' || p.id::text || '/%' then
      raise exception 'Photo upload paths are invalid';
    end if;
  else
    if p_stock_photo_path is null or p_uniform_selfie_path is null
       or p_stock_photo_path not like p.organization_id::text || '/' || p.id::text || '/%'
       or p_uniform_selfie_path not like p.organization_id::text || '/' || p.id::text || '/%' then
      raise exception 'Photo upload paths are invalid';
    end if;
  end if;

  dist   := public.distance_metres(p_latitude, p_longitude, a.store_latitude, a.store_longitude);
  radius := a.geofence_radius_metres;
  if dist > radius then
    raise exception 'You are % m from % — check-in requires % m or less.',
      round(dist)::int, a.store_name, radius;
  end if;

  insert into public.daily_logs (
    organization_id, campaign_id, brand_ambassador_id, store_id,
    attendance_date, attendance_status,
    checkin_at, checkin_latitude, checkin_longitude, checkin_distance_metres,
    notes, status, client_request_id
  ) values (
    p.organization_id, a.campaign_id, p.id, a.store_id,
    lagos_d, 'present',
    now(), p_latitude, p_longitude, round(dist::numeric, 1),
    nullif(p_notes, ''), 'open', p_client_request_id
  ) returning id into log_id;

  if p_stock_photo_path is not null then
    insert into public.daily_log_photos (organization_id, daily_log_id, photo_type, storage_path, captured_at)
    values (p.organization_id, log_id, 'stock_shelf', p_stock_photo_path, now());
  end if;
  insert into public.daily_log_photos (organization_id, daily_log_id, photo_type, storage_path, captured_at)
  values (p.organization_id, log_id, 'uniform_selfie', p_uniform_selfie_path, now());

  perform public.write_audit('daily_log.checkin', 'daily_logs', log_id,
    jsonb_build_object('assignment_id', p_assignment_id,
                       'distance_metres', round(dist::numeric,1), 'accuracy_metres', p_accuracy_metres));

  prior := jsonb_build_object('status','ok','operation','checkin',
    'daily_log_id', log_id, 'attendance_date', lagos_d, 'store_name', a.store_name,
    'campaign_id', a.campaign_id);
  perform public.complete_receipt(p_client_request_id, prior);
  return prior;
end;
$$;

-- ba_checkout (from 20260918120000_stock_count_snapshots.sql)
create or replace function public.ba_checkout(
  p_latitude            double precision,
  p_longitude           double precision,
  p_client_request_id   uuid,
  p_daily_log_id        uuid default null,
  p_stock_photo_path    text default null,
  p_uniform_selfie_path text default null,
  p_accuracy_metres     double precision default null,
  p_checkout_photo_path text default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p           public.profiles;
  lagos_d     date;
  l           public.daily_logs%rowtype;
  s           record;
  org         record;
  dist        double precision;
  outside     boolean;
  v_counting  boolean;
  missing     jsonb;
  prior       jsonb;
begin
  p := public.assert_active_ba();

  prior := public.try_consume_receipt(p_client_request_id, 'checkout', p);
  if prior is not null and prior->>'status' = 'ok' then
    return prior;
  end if;
  if prior is not null and prior->>'status' = 'pending' then
    delete from public.operation_receipts where client_request_id = p_client_request_id;
  elsif prior is not null then
    return prior;
  end if;

  lagos_d := public.org_local_date();

  select * into l from public.daily_logs
   where brand_ambassador_id = p.id
     and attendance_date = lagos_d
     and status = 'open'
     and (p_daily_log_id is null or id = p_daily_log_id)
   order by created_at desc limit 1;

  if l.id is null then
    raise exception 'No open day to check out from.';
  end if;

  if p_stock_photo_path is not null
     and not (p_stock_photo_path like p.organization_id::text || '/' || p.id::text || '/%') then
    raise exception 'Photo upload paths are invalid';
  end if;
  if p_uniform_selfie_path is not null
     and not (p_uniform_selfie_path like p.organization_id::text || '/' || p.id::text || '/%') then
    raise exception 'Photo upload paths are invalid';
  end if;
  if p_checkout_photo_path is not null
     and not (p_checkout_photo_path like p.organization_id::text || '/' || p.id::text || '/%') then
    raise exception 'Checkout photo path is invalid';
  end if;

  select * into s from public.stores where id = l.store_id;
  select settings->>'allow_out_of_geofence_checkout' as allow_flag into org
    from public.organizations where id = p.organization_id;
  select stock_count_model into v_counting
    from public.campaigns where id = l.campaign_id;

  dist    := public.distance_metres(p_latitude, p_longitude, s.latitude, s.longitude);
  outside := dist > s.geofence_radius_metres;

  if outside and coalesce(org.allow_flag, 'false') <> 'true' then
    raise exception 'You are % m from % — checkout requires % m or less.',
      round(dist)::int, s.name, s.geofence_radius_metres;
  end if;

  -- Counting campaigns: every active SKU needs both an opening and closing
  -- count before the day can be locked. The error text matches the terminal
  -- classifier on the device so offline retries stop with the message.
  if v_counting then
    select coalesce(jsonb_agg(k.name), '[]'::jsonb) into missing
    from public.skus k
    left join public.stock_snapshots o
      on o.daily_log_id = l.id and o.sku_id = k.id and o.count_type = 'opening'
    left join public.stock_snapshots c
      on c.daily_log_id = l.id and c.sku_id = k.id and c.count_type = 'closing'
    where k.campaign_id = l.campaign_id and k.status = 'active'
      and (o.id is null or c.id is null);

    if jsonb_array_length(missing) > 0 then
      raise exception 'Opening and closing stock counts must be recorded before checkout. Missing: %',
        missing;
    end if;
  end if;

  update public.daily_logs set
    checkout_at            = now(),
    checkout_latitude      = p_latitude,
    checkout_longitude     = p_longitude,
    checkout_distance_metres = round(dist::numeric, 1),
    flagged                = outside,
    status                 = 'completed'
  where id = l.id;

  if p_stock_photo_path is not null and p_uniform_selfie_path is not null then
    insert into public.daily_log_photos (organization_id, daily_log_id, photo_type, storage_path, captured_at)
    values (p.organization_id, l.id, 'checkout_stock_shelf', p_stock_photo_path, now()),
           (p.organization_id, l.id, 'checkout_uniform_selfie', p_uniform_selfie_path, now())
    on conflict do nothing;
  end if;

  if p_checkout_photo_path is not null then
    insert into public.daily_log_photos (organization_id, daily_log_id, photo_type, storage_path, captured_at)
    values (p.organization_id, l.id, 'checkout', p_checkout_photo_path, now())
    on conflict do nothing;
  end if;

  perform public.write_audit(
    case when outside then 'daily_log.checkout_flagged' else 'daily_log.checkout' end,
    'daily_logs', l.id,
    jsonb_build_object('daily_log_id', l.id, 'distance_metres', round(dist::numeric,1),
                       'outside_geofence', outside, 'accuracy_metres', p_accuracy_metres));

  prior := jsonb_build_object('status','ok','operation','checkout',
    'daily_log_id', l.id, 'flagged', outside, 'campaign_id', l.campaign_id);
  perform public.complete_receipt(p_client_request_id, prior);
  return prior;
end;
$$;

-- ba_mark_sick_leave (from 20260909130000_nullable_assignment_store.sql)
create or replace function public.ba_mark_sick_leave(
  p_note              text default null,
  p_client_request_id uuid default null,
  p_assignment_id     uuid default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p       public.profiles;
  lagos_d date;
  dow     int;
  a       record;
  log_id  uuid;
  prior   jsonb;
  v_rc    uuid := p_client_request_id;
begin
  p := public.assert_active_ba();
  if v_rc is null then
    v_rc := gen_random_uuid();
  end if;

  prior := public.try_consume_receipt(v_rc, 'sick_leave', p);
  if prior is not null and prior->>'status' = 'ok' then
    return prior;
  end if;
  if prior is not null and prior->>'status' = 'pending' then
    delete from public.operation_receipts where client_request_id = v_rc;
  elsif prior is not null then
    return prior;
  end if;

  lagos_d := public.org_local_date();
  dow     := extract(dow from lagos_d)::int;

  select ass.* into a from public.brand_ambassador_assignments ass
   where ass.id = p_assignment_id
     and brand_ambassador_id = p.id and status = 'active'
     and organization_id = p.organization_id
     and start_date <= lagos_d and (end_date is null or end_date >= lagos_d);

  if a.id is null then
    raise exception 'You have no active assignment.';
  end if;
  if a.store_id is null then
    raise exception 'This assignment has no store — attendance cannot be recorded.';
  end if;
  if dow = ANY(a.weekly_off_day) then
    raise exception 'Today is already your weekly off day.';
  end if;

  perform 1 from public.daily_logs
   where brand_ambassador_id = p.id and campaign_id = a.campaign_id
     and attendance_date = lagos_d and status <> 'cancelled';
  if found then
    raise exception 'Attendance already recorded for this campaign today.';
  end if;

  insert into public.daily_logs (
    organization_id, campaign_id, brand_ambassador_id, store_id,
    attendance_date, attendance_status, notes, status
  ) values (
    p.organization_id, a.campaign_id, p.id, a.store_id,
    lagos_d, 'sick_leave', nullif(p_note, ''), 'completed'
  ) returning id into log_id;

  perform public.write_audit('attendance.sick_leave', 'daily_logs', log_id,
    jsonb_build_object('assignment_id', p_assignment_id, 'has_note', (p_note is not null)));

  prior := jsonb_build_object('status','ok','operation','sick_leave',
    'daily_log_id', log_id, 'attendance_date', lagos_d, 'campaign_id', a.campaign_id);
  perform public.complete_receipt(v_rc, prior);
  return prior;
end;
$$;

-- ba_my_campaigns (from 00021_ba_my_campaigns.sql)
create or replace function public.ba_my_campaigns()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p     public.profiles;
  lagos date;
  rows  jsonb;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or p.role <> 'brand_ambassador' then
    raise exception 'Not a brand ambassador';
  end if;

  lagos := public.org_local_date();

  select coalesce(
           jsonb_agg(j order by j->>'start_date' desc),
           '[]'::jsonb
         )
    into rows
  from (
    select jsonb_build_object(
             'campaign_id', ass.campaign_id,
             'campaign_name', c.name,
             'status', c.status,
             'start_date', ass.start_date,
             'end_date', ass.end_date,
             'store_id', ass.store_id,
             'store_name', s.name
           ) j
    from public.brand_ambassador_assignments ass
    join public.campaigns c on c.id = ass.campaign_id
    join public.stores s    on s.id = ass.store_id
    where ass.brand_ambassador_id = p.id
      and ass.status = 'active'
      and c.status = 'active'
      and ass.start_date <= lagos
      and (ass.end_date is null or ass.end_date >= lagos)
  ) t;

  return coalesce(rows, '[]'::jsonb);
end;
$$;

-- ba_submit_leave_request (from 00025_multi_off_days_and_assignments.sql)
create or replace function public.ba_submit_leave_request(
  p_assignment_id                  uuid,
  p_leave_type                     public.leave_type,
  p_start_date                     date,
  p_end_date                       date,
  p_expected_return_date           date,
  p_supervisor_informed            boolean,
  p_supervisor_not_informed_reason text,
  p_reason                         text,
  p_supporting_document_types      text[],
  p_policy_acknowledged            boolean,
  p_client_request_id              uuid
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p          public.profiles;
  a          public.brand_ambassador_assignments;
  request_id uuid;
  prior      jsonb;
  lagos_d    date := public.org_local_date();
begin
  p := public.assert_active_ba();

  if p_client_request_id is null then
    raise exception 'A client request id is required.';
  end if;

  prior := public.try_consume_receipt(p_client_request_id, 'submit_leave_request', p);
  if prior is not null and prior->>'status' = 'ok' then return prior; end if;
  if prior is not null and prior->>'status' = 'pending' then
    delete from public.operation_receipts where client_request_id = p_client_request_id;
    prior := public.try_consume_receipt(p_client_request_id, 'submit_leave_request', p);
  elsif prior is not null then
    return prior;
  end if;

  if p_start_date < lagos_d then raise exception 'Leave cannot start in the past.'; end if;
  if p_end_date < p_start_date then raise exception 'End date must be on or after start date.'; end if;
  if p_expected_return_date <= p_end_date then
    raise exception 'Expected return date must be after the leave ends.';
  end if;
  if p_end_date - p_start_date > 365 then raise exception 'Leave period is too long.'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 2000 then
    raise exception 'Reason must be between 5 and 2000 characters.';
  end if;
  if not p_supervisor_informed and
     char_length(btrim(coalesce(p_supervisor_not_informed_reason, ''))) not between 5 and 500 then
    raise exception 'Explain why your supervisor has not been informed.';
  end if;
  if not coalesce(p_policy_acknowledged, false) then
    raise exception 'Leave policy acknowledgement is required.';
  end if;

  select * into a
  from public.brand_ambassador_assignments
  where id = p_assignment_id
    and brand_ambassador_id = p.id
    and organization_id = p.organization_id
    and status = 'active'
    and start_date <= p_start_date
    and (end_date is null or end_date >= p_start_date);

  if a.id is null then raise exception 'You have no active assignment for the leave start date.'; end if;

  if exists (
    select 1 from public.leave_requests lr
    where lr.brand_ambassador_id = p.id
      and lr.assignment_id = p_assignment_id
      and lr.status in ('pending', 'approved')
      and daterange(lr.start_date, lr.end_date, '[]') && daterange(p_start_date, p_end_date, '[]')
  ) then
    raise exception 'A pending or approved request already overlaps these dates for this assignment.';
  end if;

  insert into public.leave_requests (
    organization_id, brand_ambassador_id, store_id, assignment_id,
    leave_type, start_date, end_date, expected_return_date,
    supervisor_informed, supervisor_not_informed_reason, reason,
    supporting_document_types, policy_acknowledged_at, client_request_id
  ) values (
    p.organization_id, p.id, a.store_id, a.id,
    p_leave_type, p_start_date, p_end_date, p_expected_return_date,
    p_supervisor_informed,
    case when p_supervisor_informed then null else nullif(btrim(p_supervisor_not_informed_reason), '') end,
    btrim(p_reason),
    coalesce(p_supporting_document_types, '{}'), now(), p_client_request_id
  ) returning id into request_id;

  perform public.write_audit(
    'leave_request.submit', 'leave_requests', request_id,
    jsonb_build_object(
      'leave_type', p_leave_type,
      'start_date', p_start_date,
      'end_date', p_end_date,
      'store_id', a.store_id,
      'assignment_id', p_assignment_id
    )
  );

  prior := jsonb_build_object(
    'status', 'ok',
    'operation', 'submit_leave_request',
    'leave_request_id', request_id
  );
  perform public.complete_receipt(p_client_request_id, prior);
  return prior;
end;
$$;

-- ba_switch_brand (from 20260908123446_ba_assigned_brand_switching.sql)
create or replace function public.ba_switch_brand(p_organization_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  actor_id   uuid := auth.uid();
  lagos_date date := public.org_local_date();
  membership public.organization_memberships;
  has_assignment boolean;
begin
  if actor_id is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  select m.* into membership
  from public.organization_memberships m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = actor_id
    and m.organization_id = p_organization_id
    and m.role = 'brand_ambassador'
    and m.account_status = 'approved'
    and o.status = 'active';

  if membership.id is null then
    raise exception 'You do not have an approved membership for this brand.' using errcode = '42501';
  end if;

  select
    exists (
      select 1
      from public.brand_ambassador_assignments assignment
      join public.campaigns campaign on campaign.id = assignment.campaign_id
      where assignment.brand_ambassador_id = actor_id
        and assignment.organization_id = p_organization_id
        and assignment.status = 'active'
        and assignment.start_date <= lagos_date
        and (assignment.end_date is null or assignment.end_date >= lagos_date)
        and campaign.status = 'active'
        and campaign.start_date <= lagos_date
        and (campaign.end_date is null or campaign.end_date >= lagos_date)
    )
    or (
      exists (
        select 1
        from public.veda_assignments assignment
        where assignment.brand_ambassador_id = actor_id
          and assignment.organization_id = p_organization_id
          and assignment.status = 'active'
          and assignment.start_date <= lagos_date
          and (assignment.end_date is null or assignment.end_date >= lagos_date)
      )
      and exists (
        select 1
        from public.campaigns campaign
        where campaign.organization_id = p_organization_id
          and campaign.status = 'active'
          and campaign.start_date <= lagos_date
          and (campaign.end_date is null or campaign.end_date >= lagos_date)
      )
    )
  into has_assignment;

  if not has_assignment then
    raise exception 'You have not been assigned to an active campaign for this brand.' using errcode = '42501';
  end if;

  update public.profiles
     set organization_id = membership.organization_id,
         role = membership.role,
         account_status = membership.account_status,
         current_membership_id = membership.id
   where id = actor_id;

  return p_organization_id;
end;
$$;

-- ba_today (from 20260918120000_stock_count_snapshots.sql)
create or replace function public.ba_today()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p           public.profiles;
  lagos_d     date;
  dow         int;
  a           record;      -- each active assignment
  l           public.daily_logs%rowtype;
  sales       jsonb;
  total       int;
  stock       jsonb;
  diff_total  int;
  radius      int;
  items       jsonb := '[]'::jsonb;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p.role <> 'brand_ambassador' then
    raise exception 'Only brand ambassadors can perform this action';
  end if;

  lagos_d := public.org_local_date();
  dow     := extract(dow from lagos_d)::int;

  for a in
    select ass.*, c.name as campaign_name, c.stock_count_model as counting,
           s.name as store_name, s.address as store_address,
           s.latitude as store_latitude, s.longitude as store_longitude,
           s.geofence_radius_metres
    from public.brand_ambassador_assignments ass
    join public.campaigns c on c.id = ass.campaign_id
    left join public.stores s on s.id = ass.store_id
    where ass.brand_ambassador_id = p.id
      and ass.organization_id = p.organization_id
      and ass.status = 'active'
      and ass.start_date <= lagos_d
      and (ass.end_date is null or ass.end_date >= lagos_d)
    order by ass.start_date desc, ass.created_at desc
  loop
    l := null;
    sales := '[]'::jsonb;
    total := 0;
    stock := '[]'::jsonb;
    diff_total := 0;
    radius := a.geofence_radius_metres;

    select * into l from public.daily_logs
      where brand_ambassador_id = p.id
        and campaign_id = a.campaign_id
        and attendance_date = lagos_d
        and status <> 'cancelled'
      order by created_at desc limit 1;

    if l.id is not null then
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', e.id, 'sku_id', e.sku_id, 'sku_name', k.name,
               'sku_code', k.code, 'quantity', e.quantity, 'recorded_at', e.recorded_at))
               filter (where e.id is not null), '[]'::jsonb),
             coalesce(sum(e.quantity) filter (where e.id is not null), 0)
        into sales, total
      from public.sales_entries e
      left join public.skus k on k.id = e.sku_id
      where e.daily_log_id = l.id;
    end if;

    if a.counting then
      if l.id is not null then
        with pivot as (
          select ss.sku_id,
                 max(case when ss.count_type = 'opening' then ss.quantity end) as opening,
                 max(case when ss.count_type = 'closing' then ss.quantity end) as closing
          from public.stock_snapshots ss
          where ss.daily_log_id = l.id
          group by ss.sku_id
        )
        select coalesce(jsonb_agg(
                 jsonb_build_object(
                   'sku_id', k.id, 'sku_name', k.name, 'sku_code', k.code,
                   'opening', pv.opening, 'closing', pv.closing,
                   'diff', case when pv.opening is not null and pv.closing is not null
                                then pv.closing - pv.opening else null end)
                 order by k.name), '[]'::jsonb)
          into stock
        from public.skus k
        left join pivot pv on pv.sku_id = k.id
        where k.campaign_id = a.campaign_id and k.status = 'active';

        select coalesce(sum((j->>'diff')::integer) filter (where j->>'diff' is not null), 0)
          into diff_total
        from jsonb_array_elements(stock) j;
      else
        select coalesce(jsonb_agg(
                 jsonb_build_object(
                   'sku_id', k.id, 'sku_name', k.name, 'sku_code', k.code,
                   'opening', null, 'closing', null, 'diff', null)
                 order by k.name), '[]'::jsonb)
          into stock
        from public.skus k
        where k.campaign_id = a.campaign_id and k.status = 'active';
      end if;
    end if;

    items := items
      || jsonb_build_object(
           'assignment', jsonb_build_object(
              'id', a.id,
              'campaign_id', a.campaign_id, 'campaign_name', a.campaign_name,
              'store_id', a.store_id, 'store_name', a.store_name,
              'store_address', a.store_address,
              'store_latitude', a.store_latitude, 'store_longitude', a.store_longitude,
              'geofence_radius_metres', radius),
           'weekly_off_day', a.weekly_off_day,
           'is_weekly_off_today', coalesce(dow = ANY(a.weekly_off_day), false),
           'log', case when l.id is null then null else to_jsonb(l) - 'client_request_id' end,
           'sales', sales,
           'total_units_today', total,
           'counting', a.counting,
           'stock', stock,
           'diff_total', diff_total,
           'attendance_status', l.attendance_status,
           'log_status', l.status);
  end loop;

  return jsonb_build_object(
    'attendance_date', lagos_d,
    'assignments', items
  );
end;
$$;

-- client_create_campaign (from 20261103120000_client_campaign_approval.sql)
create or replace function public.client_create_campaign(
  p_client_request_id uuid,
  p_name text,
  p_description text default null,
  p_start_date date default null,
  p_end_date date default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor        public.profiles;
  receipt      public.operation_receipts;
  operation_key text;
  v_campaign   public.campaigns;
  v_name       text;
  v_desc       text;
  v_start      date;
  result       jsonb;
begin
  select p.* into actor
    from public.profiles p
    join public.organizations o on o.id = p.organization_id
    where p.id = auth.uid()
      and p.account_status = 'approved'
      and o.status = 'active';
  if actor.id is null or actor.role::text <> 'client' then
    raise exception 'Only approved brand clients can request a campaign' using errcode = '42501';
  end if;

  if p_client_request_id is null then
    raise exception 'A request identifier is required' using errcode = '22023';
  end if;

  v_name := btrim(coalesce(p_name, ''));
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'Campaign name must be between 2 and 120 characters' using errcode = '22023';
  end if;

  v_desc := nullif(btrim(coalesce(p_description, '')), '');
  if v_desc is not null and length(v_desc) > 2000 then
    raise exception 'Description must be 2000 characters or fewer' using errcode = '22023';
  end if;

  v_start := coalesce(p_start_date, public.org_local_date());
  if p_end_date is not null and p_end_date < v_start then
    raise exception 'End date must be on or after the start date' using errcode = '22023';
  end if;

  operation_key := 'client.campaign.create:' || md5(jsonb_build_object(
    'name', v_name,
    'description', v_desc,
    'start_date', v_start,
    'end_date', p_end_date
  )::text);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_client_request_id::text, 0)
  );
  select * into receipt from public.operation_receipts
    where client_request_id = p_client_request_id;
  if found then
    if receipt.brand_ambassador_id <> actor.id
      or receipt.organization_id <> actor.organization_id
      or receipt.operation <> operation_key then
      raise exception 'Request identifier already used' using errcode = '42501';
    end if;
    return receipt.result;
  end if;

  if not public.check_rate_limit('client.campaign:' || actor.id::text, 10, 3600) then
    raise exception 'Too many campaign requests; try again later' using errcode = '42900';
  end if;

  insert into public.campaigns
    (organization_id, name, description, start_date, end_date, status, requested_by)
  values
    (actor.organization_id, v_name, v_desc, v_start, p_end_date, 'pending_approval', actor.id)
  returning * into v_campaign;

  insert into public.audit_logs
    (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values
    (actor.organization_id, actor.id, 'campaign.request', 'campaigns', v_campaign.id,
     jsonb_build_object('name', v_campaign.name, 'status', v_campaign.status));

  result := jsonb_build_object(
    'status', 'ok',
    'campaign_id', v_campaign.id,
    'campaign_status', v_campaign.status
  );

  insert into public.operation_receipts
    (organization_id, brand_ambassador_id, client_request_id, operation, result)
  values
    (actor.organization_id, actor.id, p_client_request_id, operation_key, result);

  return result;
end;
$$;

-- Guard: no core attendance function may hardcode the Lagos date again.
do $$
declare remaining int;
begin
  select count(*) into remaining
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('ba_brand_options', 'ba_checkin', 'ba_checkout', 'ba_mark_sick_leave', 'ba_my_campaigns', 'ba_submit_leave_request', 'ba_switch_brand', 'ba_today', 'client_create_campaign')
    and p.prosrc like '%Africa/Lagos%';
  if remaining > 0 then
    raise exception 'Attendance date still hardcodes Africa/Lagos in % function(s)', remaining;
  end if;
end $$;

commit;
