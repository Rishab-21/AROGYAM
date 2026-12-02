alter table public.appointments
  add column if not exists notes text not null default '',
  add column if not exists reminder_minutes integer not null default 60
    check (reminder_minutes in (0, 60, 1440, 1500));
