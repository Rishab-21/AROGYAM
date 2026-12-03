-- Let patients request a preferred time even when a clinician has not published slots.
-- Only accepted appointments reserve a clinician's time; requests remain nonbinding.

drop index if exists public.appointments_provider_slot_unique;
create unique index if not exists appointments_confirmed_provider_slot_unique
  on public.appointments(provider_id, appointment_date, appointment_time)
  where provider_id is not null and appointment_status = 'confirmed';

create or replace function public.guard_professional_appointment()
returns trigger language plpgsql security definer set search_path = public
as $$
declare verified boolean;
begin
  if tg_op = 'INSERT' and new.provider_id is not null then
    if new.user_id <> auth.uid() or public.current_arogyam_role() not in ('patient','citizen') then
      raise exception 'Only patients and citizens can request an appointment';
    end if;
    select exists (
      select 1 from public.professional_applications a
      join public.professional_profiles p on p.user_id = a.user_id
      join public.user_roles r on r.user_id = a.user_id and r.role = a.role
      where a.user_id = new.provider_id and a.review_status = 'verified'
        and (new.appointment_kind <> 'video' or p.accepts_video)
    ) into verified;
    if not verified then raise exception 'This professional is not available for appointment requests'; end if;
    if (new.appointment_date + new.appointment_time) <= now() then
      raise exception 'Choose a future date and time';
    end if;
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
              and a.appointment_status = 'confirmed'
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
