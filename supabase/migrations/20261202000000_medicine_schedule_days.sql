-- Save selected weekdays so reminders match the schedule on every device.
alter table public.medicines
  add column if not exists schedule_days integer[] not null default array[0, 1, 2, 3, 4, 5, 6];

alter table public.medicines
  drop constraint if exists medicines_schedule_days_valid;

alter table public.medicines
  add constraint medicines_schedule_days_valid
  check (
    cardinality(schedule_days) between 1 and 7
    and schedule_days <@ array[0, 1, 2, 3, 4, 5, 6]
  );
