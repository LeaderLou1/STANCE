-- Guest report submission, resident approval, and pilot partner queues.

alter table public.districts
  add column if not exists pilot_active boolean not null default false;

alter table public.representatives
  add column if not exists verified_contact_email text,
  add column if not exists email_verified_at timestamptz;

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 5 and 120),
  description text not null check (char_length(btrim(description)) between 10 and 2000),
  category text not null check (char_length(btrim(category)) between 2 and 80),
  district_id uuid not null references public.districts(id) on delete restrict,
  district_number smallint not null check (district_number between 1 and 51),
  lat double precision not null check (lat between 40.4 and 41.0),
  lng double precision not null check (lng between -74.3 and -73.6),
  photo_path text,
  reporter_email text not null,
  status text not null default 'Pending Email Verification'
    check (status in (
      'Pending Email Verification',
      'Pending Resident Approval',
      'Submitted',
      'In Progress',
      'Resolved',
      'Rejected'
    )),
  status_token_hash text not null,
  email_verification_token_hash text,
  email_verification_expires_at timestamptz,
  reporter_email_verified_at timestamptz,
  resident_approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reports_approval_requires_verified_email
    check (
      resident_approved_at is null
      or reporter_email_verified_at is not null
    )
);

alter table public.reports
  add column if not exists district_id uuid references public.districts(id) on delete restrict,
  add column if not exists district_number smallint,
  add column if not exists lat double precision,
  add column if not exists lng double precision,
  add column if not exists photo_path text,
  add column if not exists reporter_email text,
  add column if not exists status_token_hash text,
  add column if not exists email_verification_token_hash text,
  add column if not exists email_verification_expires_at timestamptz,
  add column if not exists reporter_email_verified_at timestamptz,
  add column if not exists resident_approved_at timestamptz,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create unique index if not exists reports_status_token_hash_idx
  on public.reports (status_token_hash)
  where status_token_hash is not null;
create unique index if not exists reports_email_verification_token_hash_idx
  on public.reports (email_verification_token_hash)
  where email_verification_token_hash is not null;
create index if not exists reports_pilot_queue_idx
  on public.reports (district_id, status, created_at desc)
  where resident_approved_at is not null;

create table if not exists public.report_uploads (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null unique,
  expires_at timestamptz not null,
  report_id uuid references public.reports(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists report_uploads_expired_idx
  on public.report_uploads (expires_at)
  where report_id is null;

create table if not exists public.report_status_events (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports(id) on delete cascade,
  actor_profile_id uuid references auth.users(id) on delete set null,
  status text not null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists report_status_events_report_idx
  on public.report_status_events (report_id, created_at asc);

alter table public.reports enable row level security;
alter table public.report_uploads enable row level security;
alter table public.report_status_events enable row level security;

revoke all on public.reports from public, anon, authenticated;
revoke all on public.report_uploads from public, anon, authenticated;
revoke all on public.report_status_events from public, anon, authenticated;
grant all on public.reports to service_role;
grant all on public.report_uploads to service_role;
grant all on public.report_status_events to service_role;

-- A private bucket for guest uploads; uploads use short-lived signed tokens.
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'report-media',
  'report-media',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace view public.active_report_media_paths
with (security_invoker = true)
as
  select photo_path as storage_path
    from public.reports
   where photo_path is not null;

revoke all on public.active_report_media_paths from public, anon, authenticated;
grant select on public.active_report_media_paths to service_role;

-- The rate-limit API calls this signature; keep counters atomic under concurrency.
create or replace function public.check_report_rate_limit(
  p_rate_key text,
  p_window_start timestamptz,
  p_max_requests integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_count integer;
begin
  if p_rate_key is null
     or length(p_rate_key) <> 64
     or p_max_requests < 1 then
    raise exception 'Invalid report rate-limit parameters';
  end if;

  insert into public.report_rate_limits (
    bucket_key,
    window_started_at,
    request_count
  )
  values (p_rate_key, p_window_start, 1)
  on conflict (bucket_key) do update
    set window_started_at = case
          when public.report_rate_limits.window_started_at < excluded.window_started_at
            then excluded.window_started_at
          else public.report_rate_limits.window_started_at
        end,
        request_count = case
          when public.report_rate_limits.window_started_at < excluded.window_started_at
            then 1
          else public.report_rate_limits.request_count + 1
        end
  returning request_count into current_count;

  return current_count <= p_max_requests;
end;
$$;

revoke all on function public.check_report_rate_limit(text, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.check_report_rate_limit(text, timestamptz, integer)
  to service_role;

create or replace function public.report_workflow_ready()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select to_regclass('public.reports') is not null
     and to_regclass('public.report_uploads') is not null
     and to_regclass('public.report_status_events') is not null
     and to_regclass('public.report_rate_limits') is not null
     and to_regprocedure(
       'public.check_report_rate_limit(text,timestamptz,integer)'
     ) is not null
     and to_regprocedure(
       'public.resolve_district_for_point(double precision,double precision)'
     ) is not null
     and to_regprocedure(
       'public.verify_report_email(text,timestamptz)'
     ) is not null
     and to_regprocedure(
       'public.approve_report(text,timestamptz)'
     ) is not null
     and to_regprocedure(
       'public.update_pilot_report_status(uuid,uuid,text,text)'
     ) is not null
     and exists (
       select 1
         from storage.buckets
        where id = 'report-media'
          and public = false
           and file_size_limit = 10485760
           and allowed_mime_types @> array[
             'image/jpeg',
             'image/png',
             'image/webp'
           ]::text[]
     )
     and exists (
       select 1
         from public.districts district
         join public.profiles profile
           on profile.district_id = district.id
          and profile.role = 'representative'
        where district.pilot_active
     );
$$;

revoke all on function public.report_workflow_ready()
  from public, anon, authenticated;
grant execute on function public.report_workflow_ready()
  to service_role;

create or replace function public.verify_report_email(
  p_token_hash text,
  p_verified_at timestamptz
)
returns table (report_id uuid, report_status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  target_id uuid;
  current_status text;
begin
  update public.reports
     set reporter_email_verified_at = p_verified_at,
         status = 'Pending Resident Approval',
         updated_at = p_verified_at
   where email_verification_token_hash = p_token_hash
     and email_verification_expires_at > p_verified_at
     and reporter_email_verified_at is null
  returning id, status into target_id, current_status;

  if target_id is null then
    select id, status
      into target_id, current_status
      from public.reports
     where email_verification_token_hash = p_token_hash
       and email_verification_expires_at > p_verified_at
       and reporter_email_verified_at is not null
       and status in ('Pending Resident Approval', 'Submitted', 'In Progress', 'Resolved');

    if target_id is null then
      return;
    end if;
  else
    insert into public.report_status_events (report_id, status)
    values (target_id, 'Pending Resident Approval');
  end if;

  return query
    select target_id, current_status;
end;
$$;

revoke all on function public.verify_report_email(text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.verify_report_email(text, timestamptz)
  to service_role;

create or replace function public.approve_report(
  p_status_token_hash text,
  p_approved_at timestamptz
)
returns table (report_id uuid, report_status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  target_id uuid;
  current_status text;
begin
  update public.reports
     set resident_approved_at = p_approved_at,
         status = 'Submitted',
         updated_at = p_approved_at
   where status_token_hash = p_status_token_hash
     and reporter_email_verified_at is not null
     and resident_approved_at is null
     and status = 'Pending Resident Approval'
     and exists (
       select 1
         from public.districts district
         join public.profiles profile
           on profile.district_id = district.id
          and profile.role = 'representative'
        where district.id = public.reports.district_id
          and district.pilot_active
     )
  returning id, status into target_id, current_status;

  if target_id is null then
    select id, status
      into target_id, current_status
      from public.reports
     where status_token_hash = p_status_token_hash
       and reporter_email_verified_at is not null
       and resident_approved_at is not null
       and status in ('Submitted', 'In Progress', 'Resolved');

    if target_id is null then
      return;
    end if;
  else
    insert into public.report_status_events (report_id, status)
    values (target_id, 'Submitted');
  end if;

  return query
    select target_id, current_status;
end;
$$;

revoke all on function public.approve_report(text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.approve_report(text, timestamptz)
  to service_role;

create or replace function public.update_pilot_report_status(
  p_report_id uuid,
  p_actor_profile_id uuid,
  p_status text,
  p_note text
)
returns table (report_status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_role text;
  actor_district_id uuid;
  target_district_id uuid;
  current_status text;
begin
  if p_status not in ('In Progress', 'Resolved')
     or (p_note is not null and length(p_note) > 500) then
    raise exception 'Invalid report status update';
  end if;

  select role, district_id
    into actor_role, actor_district_id
    from public.profiles
   where id = p_actor_profile_id;

  if actor_role is null or actor_role not in ('representative', 'admin') then
    raise exception 'Pilot partner authorization required';
  end if;

  select district_id, status
    into target_district_id, current_status
    from public.reports
   where id = p_report_id
     and resident_approved_at is not null
   for update;

  if current_status is null then
    raise exception 'Submitted report not found';
  end if;

  if not exists (
    select 1 from public.districts
     where id = target_district_id and pilot_active
  ) then
    raise exception 'This district is not an active pilot';
  end if;

  if actor_role = 'representative'
     and actor_district_id is distinct from target_district_id then
    raise exception 'Report is outside your assigned pilot district';
  end if;

  if (current_status = 'Submitted' and p_status <> 'In Progress')
     or (current_status = 'In Progress' and p_status <> 'Resolved')
     or current_status not in ('Submitted', 'In Progress') then
    raise exception 'Invalid report status transition';
  end if;

  update public.reports
     set status = p_status,
         updated_at = now()
   where id = p_report_id;

  insert into public.report_status_events (
    report_id,
    actor_profile_id,
    status,
    note
  )
  values (
    p_report_id,
    p_actor_profile_id,
    p_status,
    nullif(btrim(p_note), '')
  );

  return query select p_status;
end;
$$;

revoke all on function public.update_pilot_report_status(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.update_pilot_report_status(uuid, uuid, text, text)
  to service_role;

-- Public directory reads must not expose hand-verified delivery contacts.
revoke all on public.representatives from public, anon, authenticated;
grant select (
  id,
  name,
  district,
  district_id,
  council_member_id,
  term_start,
  term_end,
  created_at,
  updated_at
) on public.representatives to anon, authenticated;

-- The application performs validated mutations through server routes.
revoke update on public.issues from public, anon, authenticated;
