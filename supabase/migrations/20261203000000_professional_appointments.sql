-- Secure role, credential review, directory, availability and appointment foundation.
-- Roles and verification live outside user-editable auth metadata.

create type public.arogyam_role as enum ('patient', 'doctor', 'nurse', 'citizen', 'admin');
create type public.professional_review_status as enum ('pending', 'verified', 'rejected');
create type public.professional_appointment_status as enum ('requested', 'confirmed', 'cancelled', 'completed');

create table public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role public.arogyam_role not null default 'patient',
  created_at timestamptz not null default now()
);

create or replace function public.current_arogyam_role()
returns public.arogyam_role language sql stable security definer
set search_path = public
as $$ select role from public.user_roles where user_id = auth.uid() $$;

create table public.professional_applications (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role public.arogyam_role not null check (role in ('doctor', 'nurse')),
  full_name text not null check (length(trim(full_name)) between 2 and 120),
  specialization text not null default '',
  workplace text not null default '',
  registration_number text not null check (length(trim(registration_number)) between 2 and 100),
  country_code text not null default 'IN' check (country_code ~ '^[A-Z]{2}$'),
  certificate_path text not null,
  review_status public.professional_review_status not null default 'pending',
  review_note text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id)
);

create table public.professional_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role public.arogyam_role not null check (role in ('doctor', 'nurse')),
  specialization text not null default '',
  workplace text not null default '',
  bio text not null default '',
  consultation_fee_minor integer not null default 0 check (consultation_fee_minor >= 0),
  currency char(3) not null default 'INR',
  accepts_video boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.professional_availability (
  id uuid primary key default gen_random_uuid(),
  professional_id uuid not null references public.professional_profiles(user_id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  slot_minutes smallint not null default 30 check (slot_minutes between 10 and 120),
  is_available boolean not null default true,
  check (ends_at > starts_at),
  unique (professional_id, starts_at)
);

alter table public.appointments
  add column provider_id uuid references public.professional_profiles(user_id),
  add column appointment_status public.professional_appointment_status not null default 'requested',
  add column appointment_kind text not null default 'in_person' check (appointment_kind in ('in_person', 'video')),
  add column duration_minutes smallint not null default 30 check (duration_minutes between 10 and 120),
  add column video_room_name text,
  add column video_room_url text,
  add column video_room_expires_at timestamptz;

create index professional_directory_idx on public.professional_profiles(role, specialization);
create index professional_availability_start_idx on public.professional_availability(professional_id, starts_at) where is_available;
create index appointments_provider_date_idx on public.appointments(provider_id, appointment_date, appointment_time);
create unique index appointments_provider_slot_unique on public.appointments(provider_id, appointment_date, appointment_time)
  where provider_id is not null and appointment_status in ('requested', 'confirmed');

-- New users get the ordinary patient role. This trigger ignores all client-provided metadata.
create or replace function public.assign_default_patient_role()
returns trigger language plpgsql security definer set search_path = public
as $$ begin
  insert into public.user_roles(user_id, role) values (new.id, 'patient') on conflict (user_id) do nothing;
  return new;
end $$;
create trigger auth_user_default_role after insert on auth.users
for each row execute function public.assign_default_patient_role();
insert into public.user_roles(user_id, role) select id, 'patient' from auth.users on conflict do nothing;

alter table public.user_roles enable row level security;
alter table public.professional_applications enable row level security;
alter table public.professional_profiles enable row level security;
alter table public.professional_availability enable row level security;

create policy "Users read own role" on public.user_roles for select to authenticated using (user_id = auth.uid());
-- Users may select between the two public account types; this cannot grant professional or admin access.
create policy "Users set public account role" on public.user_roles for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and role in ('patient','citizen'));
grant update on public.user_roles to authenticated;
create policy "Users submit own professional application" on public.professional_applications for insert to authenticated
  with check (user_id = auth.uid() and review_status = 'pending' and reviewed_at is null and reviewed_by is null);
create policy "Users read own application" on public.professional_applications for select to authenticated using (user_id = auth.uid());
create policy "Verified professionals are public" on public.professional_profiles for select to authenticated
  using (exists (select 1 from public.professional_applications a where a.user_id = professional_profiles.user_id and a.review_status = 'verified'));
create policy "Professionals manage own profile" on public.professional_profiles for all to authenticated
  using (user_id = auth.uid() and public.current_arogyam_role() in ('doctor','nurse')
    and exists (select 1 from public.professional_applications a where a.user_id = auth.uid() and a.review_status = 'verified'))
  with check (user_id = auth.uid() and role = public.current_arogyam_role() and public.current_arogyam_role() in ('doctor','nurse')
    and exists (select 1 from public.professional_applications a where a.user_id = auth.uid() and a.review_status = 'verified'));
create policy "Availability is visible to signed in users" on public.professional_availability for select to authenticated
  using (exists (select 1 from public.professional_applications a where a.user_id = professional_id and a.review_status = 'verified'));
create policy "Professionals manage own availability" on public.professional_availability for all to authenticated
  using (professional_id = auth.uid() and public.current_arogyam_role() in ('doctor','nurse')
    and exists (select 1 from public.professional_applications a where a.user_id = auth.uid() and a.review_status = 'verified'))
  with check (professional_id = auth.uid() and public.current_arogyam_role() in ('doctor','nurse')
    and exists (select 1 from public.professional_applications a where a.user_id = auth.uid() and a.review_status = 'verified'));

-- Replace prior owner-only policies with participant-scoped policies.
do $$
declare existing_policy record;
begin
  for existing_policy in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'appointments'
  loop
    execute format('drop policy if exists %I on public.appointments', existing_policy.policyname);
  end loop;
end $$;
create policy "Patients access own appointments" on public.appointments for select to authenticated
  using (user_id = auth.uid() or provider_id = auth.uid());
create policy "Patients create own bookings" on public.appointments for insert to authenticated
  with check (user_id = auth.uid() and (provider_id is null or public.current_arogyam_role() in ('patient','citizen')));
create policy "Participants update appointments" on public.appointments for update to authenticated
  using (user_id = auth.uid() or (provider_id = auth.uid() and public.current_arogyam_role() in ('doctor','nurse')))
  with check (user_id = auth.uid() or (provider_id = auth.uid() and public.current_arogyam_role() in ('doctor','nurse')));
create policy "Patients delete own reminders" on public.appointments for delete to authenticated using (user_id = auth.uid() and provider_id is null);

-- Validate patient-created appointment bookings and keep client updates from changing who/when is booked.
create or replace function public.guard_professional_appointment()
returns trigger language plpgsql security definer set search_path = public
as $$
declare verified boolean;
begin
  if tg_op = 'INSERT' and new.provider_id is not null then
    if new.user_id <> auth.uid() or public.current_arogyam_role() not in ('patient','citizen') then
      raise exception 'Only patients and citizens can book a professional';
    end if;
    select exists (
      select 1 from public.professional_applications a
      join public.professional_availability v on v.professional_id = a.user_id
      join public.professional_profiles p on p.user_id = a.user_id
      join public.user_roles r on r.user_id = a.user_id and r.role = a.role
      where a.user_id = new.provider_id and a.review_status = 'verified'
        and v.is_available and v.starts_at = (new.appointment_date + new.appointment_time)
        and v.ends_at >= v.starts_at + make_interval(mins => new.duration_minutes)
        and (new.appointment_kind <> 'video' or p.accepts_video)
    ) into verified;
    if not verified then raise exception 'Professional or appointment time is not available'; end if;
    new.appointment_status := 'requested';
    new.appointment_kind := coalesce(new.appointment_kind, 'in_person');
  elsif tg_op = 'UPDATE' and old.provider_id is not null then
    if auth.uid() = old.user_id then
      if new.provider_id is distinct from old.provider_id or new.user_id is distinct from old.user_id
        or new.appointment_date is distinct from old.appointment_date or new.appointment_time is distinct from old.appointment_time
        or new.appointment_status is distinct from old.appointment_status or new.appointment_kind is distinct from old.appointment_kind
        or new.duration_minutes is distinct from old.duration_minutes or new.video_room_name is distinct from old.video_room_name
        or new.video_room_url is distinct from old.video_room_url or new.video_room_expires_at is distinct from old.video_room_expires_at then
        raise exception 'Patients cannot change a booked appointment; cancel it and request another time';
      end if;
    elsif auth.uid() = old.provider_id then
      if public.current_arogyam_role() not in ('doctor','nurse') or new.provider_id is distinct from old.provider_id
        or new.user_id is distinct from old.user_id or new.appointment_date is distinct from old.appointment_date
        or new.appointment_time is distinct from old.appointment_time
        or new.appointment_kind is distinct from old.appointment_kind or new.duration_minutes is distinct from old.duration_minutes
        or new.video_room_name is distinct from old.video_room_name or new.video_room_url is distinct from old.video_room_url
        or new.video_room_expires_at is distinct from old.video_room_expires_at
        or (new.appointment_status is distinct from old.appointment_status and new.appointment_status not in ('confirmed','cancelled','completed')) then
        raise exception 'Clinician may only update the appointment status';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger guard_professional_appointment before insert or update on public.appointments
for each row execute function public.guard_professional_appointment();

create policy "Admins review applications" on public.professional_applications for update to authenticated
  using (public.current_arogyam_role() = 'admin') with check (public.current_arogyam_role() = 'admin');
create policy "Admins read all applications" on public.professional_applications for select to authenticated
  using (public.current_arogyam_role() = 'admin');
create policy "Admins assign roles" on public.user_roles for update to authenticated
  using (public.current_arogyam_role() = 'admin') with check (public.current_arogyam_role() = 'admin');
create policy "Admins upsert directory profiles" on public.professional_profiles for insert to authenticated
  with check (public.current_arogyam_role() = 'admin');
grant update on public.professional_applications, public.user_roles to authenticated;

-- Registration evidence is private; only the applicant can upload/read their own folder.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('professional-certificates', 'professional-certificates', false, 2097151, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
create policy "Applicants upload own certificate" on storage.objects for insert to authenticated
  with check (bucket_id = 'professional-certificates' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Applicants read own certificate" on storage.objects for select to authenticated
  using (bucket_id = 'professional-certificates' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Admins review private certificates" on storage.objects for select to authenticated
  using (bucket_id = 'professional-certificates' and public.current_arogyam_role() = 'admin');

revoke all on public.user_roles, public.professional_applications from anon;
grant select on public.user_roles to authenticated;
grant select, insert on public.professional_applications to authenticated;
grant select, insert, update on public.professional_profiles to authenticated;
grant select, insert, update, delete on public.professional_availability to authenticated;
grant select, insert, update, delete on public.appointments to authenticated;

