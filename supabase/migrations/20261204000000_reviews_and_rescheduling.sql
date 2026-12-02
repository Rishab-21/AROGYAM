-- Verified-care directory ranking and appointment proposals.
alter table public.professional_profiles
  add column if not exists average_rating numeric(3,2) not null default 0 check (average_rating between 0 and 5),
  add column if not exists rating_count integer not null default 0 check (rating_count >= 0);

create table public.professional_reviews (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique references public.appointments(id) on delete cascade,
  patient_id uuid not null references auth.users(id) on delete cascade,
  provider_id uuid not null references public.professional_profiles(user_id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  created_at timestamptz not null default now()
);
alter table public.professional_reviews enable row level security;
create policy "Patients read their own professional ratings" on public.professional_reviews
  for select to authenticated using (patient_id = auth.uid());
create policy "Patient rates a completed appointment once" on public.professional_reviews
  for insert to authenticated with check (
    patient_id = auth.uid() and exists (
      select 1 from public.appointments a where a.id = appointment_id
      and a.user_id = auth.uid() and a.provider_id = professional_reviews.provider_id
      and a.appointment_status = 'completed'
    )
  );
grant select, insert on public.professional_reviews to authenticated;

create view public.professional_review_summary with (security_invoker = false) as
  select provider_id, count(*)::integer as rating_count, round(avg(rating)::numeric,2) as average_rating
  from public.professional_reviews group by provider_id;
grant select on public.professional_review_summary to authenticated;

-- Aggregate ratings on the profile so the directory can sort without exposing patient details.
create or replace function public.refresh_professional_rating()
returns trigger language plpgsql security definer set search_path = public
as $$
declare target_provider uuid;
begin
  if tg_op = 'DELETE' then target_provider := old.provider_id; else target_provider := new.provider_id; end if;
  update public.professional_profiles p
  set rating_count = r.total,
      average_rating = case when r.total = 0 then 0 else round(r.mean::numeric, 2) end
  from (
    select count(*)::integer as total, coalesce(avg(rating),0)::numeric as mean
    from public.professional_reviews where provider_id = target_provider
  ) r
  where p.user_id = target_provider;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger professional_review_rating_aggregate
  after insert or delete on public.professional_reviews
  for each row execute function public.refresh_professional_rating();

-- Limit profile updates so clients cannot write aggregate rating columns.
revoke update on public.professional_profiles from authenticated;
grant update (display_name, specialization, workplace, bio, consultation_fee_minor, currency, accepts_video, updated_at)
  on public.professional_profiles to authenticated;

alter table public.appointments
  add column if not exists proposed_date date,
  add column if not exists proposed_time time;
create unique index if not exists appointments_provider_proposal_unique
  on public.appointments(provider_id, proposed_date, proposed_time)
  where provider_id is not null and proposed_date is not null;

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
    return new;
  end if;

  if tg_op <> 'UPDATE' or old.provider_id is null then return new; end if;

  if auth.uid() = old.user_id then
    if new.provider_id is distinct from old.provider_id or new.user_id is distinct from old.user_id
      or new.title is distinct from old.title or new.doctor is distinct from old.doctor
      or new.appointment_kind is distinct from old.appointment_kind
      or new.duration_minutes is distinct from old.duration_minutes
      or new.local_id is distinct from old.local_id or new.location is distinct from old.location
      or new.reminder_minutes is distinct from old.reminder_minutes or new.notes is distinct from old.notes
      or new.proposed_date is distinct from old.proposed_date or new.proposed_time is distinct from old.proposed_time
      or new.video_room_name is distinct from old.video_room_name or new.video_room_url is distinct from old.video_room_url
      or new.video_room_expires_at is distinct from old.video_room_expires_at then
      raise exception 'Patients cannot change appointment details';
    end if;
    if new.appointment_status = 'cancelled' and old.appointment_status in ('requested','confirmed') then
      if new.appointment_date is distinct from old.appointment_date or new.appointment_time is distinct from old.appointment_time then raise exception 'Cancelled appointment time cannot be changed'; end if;
      return new;
    end if;
    if old.appointment_status = 'requested' and old.proposed_date is not null and new.appointment_status = 'confirmed'
      and new.proposed_date = old.proposed_date and new.proposed_time = old.proposed_time
      and new.appointment_date = old.proposed_date and new.appointment_time = old.proposed_time then
      new.proposed_date := null; new.proposed_time := null;
      return new;
    end if;
    raise exception 'Patients may only accept a proposed time or cancel their request';
  elsif auth.uid() = old.provider_id then
    if public.current_arogyam_role() not in ('doctor','nurse')
      or new.provider_id is distinct from old.provider_id or new.user_id is distinct from old.user_id
      or new.title is distinct from old.title or new.doctor is distinct from old.doctor
      or new.local_id is distinct from old.local_id or new.location is distinct from old.location
      or new.reminder_minutes is distinct from old.reminder_minutes or new.notes is distinct from old.notes
      or new.appointment_date is distinct from old.appointment_date or new.appointment_time is distinct from old.appointment_time
      or new.appointment_kind is distinct from old.appointment_kind or new.duration_minutes is distinct from old.duration_minutes
      or new.video_room_name is distinct from old.video_room_name or new.video_room_url is distinct from old.video_room_url
      or new.video_room_expires_at is distinct from old.video_room_expires_at then
      raise exception 'Professionals can only respond to the appointment request';
    end if;
    if new.appointment_status = 'requested' and old.appointment_status = 'requested'
      and new.proposed_date is not null and new.proposed_time is not null then
      select exists (
        select 1 from public.professional_availability v
        where v.professional_id = old.provider_id and v.is_available
          and v.starts_at = (new.proposed_date + new.proposed_time)
          and v.ends_at >= v.starts_at + make_interval(mins => old.duration_minutes)
          and not exists (
            select 1 from public.appointments a
            where a.provider_id = old.provider_id and a.id <> old.id
              and a.appointment_date = new.proposed_date and a.appointment_time = new.proposed_time
              and a.appointment_status in ('requested','confirmed')
          )
          and not exists (
            select 1 from public.appointments a
            where a.provider_id = old.provider_id and a.id <> old.id
              and a.proposed_date = new.proposed_date and a.proposed_time = new.proposed_time
          )
      ) into verified;
      if not verified then raise exception 'Choose one of your available appointment times'; end if;
      return new;
    end if;
    if new.proposed_date is distinct from old.proposed_date or new.proposed_time is distinct from old.proposed_time then
      raise exception 'A proposed time must be sent as a pending appointment request';
    end if;
    if (old.appointment_status = 'requested' and old.proposed_date is null and new.appointment_status in ('confirmed','cancelled'))
      or (old.appointment_status = 'confirmed' and new.appointment_status in ('completed','cancelled')) then
      return new;
    end if;
    raise exception 'Invalid professional response for current appointment status';
  end if;
  raise exception 'Only appointment participants can update this appointment';
end $$;

create or replace function public.sync_professional_slot_availability()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' and new.provider_id is not null then
    update public.professional_availability set is_available = false
      where professional_id = new.provider_id and starts_at = (new.appointment_date + new.appointment_time);
    return new;
  end if;
  if tg_op = 'UPDATE' and old.provider_id is not null then
    if new.proposed_date is distinct from old.proposed_date or new.proposed_time is distinct from old.proposed_time then
      if old.proposed_date is not null then
        update public.professional_availability v set is_available = true
        where v.professional_id = old.provider_id and v.starts_at = (old.proposed_date + old.proposed_time)
          and not exists (select 1 from public.appointments a where a.provider_id = old.provider_id
            and a.id <> old.id and ((a.appointment_date = old.proposed_date and a.appointment_time = old.proposed_time
              and a.appointment_status in ('requested','confirmed')) or
              (a.proposed_date = old.proposed_date and a.proposed_time = old.proposed_time)));
      end if;
      if new.proposed_date is not null then
        update public.professional_availability set is_available = false
        where professional_id = new.provider_id and starts_at = (new.proposed_date + new.proposed_time);
      end if;
    end if;
    if new.appointment_status = 'cancelled' and old.appointment_status <> 'cancelled' then
      update public.professional_availability v set is_available = true
      where v.professional_id = old.provider_id and v.starts_at = (old.appointment_date + old.appointment_time)
        and not exists (select 1 from public.appointments a where a.provider_id = old.provider_id
          and a.id <> old.id and a.appointment_date = old.appointment_date and a.appointment_time = old.appointment_time
          and a.appointment_status in ('requested','confirmed'));
      if old.proposed_date is not null then
        update public.professional_availability v set is_available = true
        where v.professional_id = old.provider_id and v.starts_at = (old.proposed_date + old.proposed_time)
          and not exists (select 1 from public.appointments a where a.provider_id = old.provider_id
            and a.id <> old.id and ((a.appointment_date = old.proposed_date and a.appointment_time = old.proposed_time
              and a.appointment_status in ('requested','confirmed')) or
              (a.proposed_date = old.proposed_date and a.proposed_time = old.proposed_time)));
      end if;
    elsif (new.appointment_date is distinct from old.appointment_date or new.appointment_time is distinct from old.appointment_time)
      and new.appointment_status = 'confirmed' then
      update public.professional_availability v set is_available = true
      where v.professional_id = old.provider_id and v.starts_at = (old.appointment_date + old.appointment_time)
        and not exists (select 1 from public.appointments a where a.provider_id = old.provider_id
          and a.id <> old.id and a.appointment_date = old.appointment_date and a.appointment_time = old.appointment_time
          and a.appointment_status in ('requested','confirmed'));
      update public.professional_availability set is_available = false
        where professional_id = new.provider_id and starts_at = (new.appointment_date + new.appointment_time);
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger sync_appointment_slot_availability after insert or update or delete on public.appointments
  for each row execute function public.sync_professional_slot_availability();

-- Keep clinician review, role assignment and directory publication atomic.
create or replace function public.admin_review_professional(target_user_id uuid, approve boolean, note text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare application public.professional_applications%rowtype;
begin
  if auth.uid() is null or public.current_arogyam_role() is distinct from 'admin' then
    raise exception 'Only an Arogyam administrator can review professionals';
  end if;
  select * into application from public.professional_applications where user_id = target_user_id for update;
  if not found then raise exception 'Professional application not found'; end if;
  if application.review_status <> 'pending' then raise exception 'This application has already been reviewed'; end if;

  if approve then
    update public.user_roles set role = application.role where user_id = target_user_id;
    insert into public.professional_profiles(user_id, display_name, role, specialization, workplace)
      values (target_user_id, application.full_name, application.role, application.specialization, application.workplace)
      on conflict (user_id) do update set display_name = excluded.display_name,
        role = excluded.role, specialization = excluded.specialization, workplace = excluded.workplace;
  else
    update public.user_roles set role = 'patient' where user_id = target_user_id;
  end if;

  update public.professional_applications
  set review_status = case when approve then 'verified'::public.professional_review_status else 'rejected'::public.professional_review_status end,
      review_note = nullif(trim(note), ''), reviewed_at = now(), reviewed_by = auth.uid()
  where user_id = target_user_id;
end $$;
revoke all on function public.admin_review_professional(uuid, boolean, text) from public;
grant execute on function public.admin_review_professional(uuid, boolean, text) to authenticated;
