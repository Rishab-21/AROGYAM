-- Let signed-in patients see only the public directory data for verified
-- clinicians. A direct policy subquery against professional_applications is
-- filtered by that table's own RLS (which hides other users' applications),
-- so verification must be checked through a narrowly scoped definer function.
create or replace function public.is_verified_professional(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.professional_applications a
    where a.user_id = target_user_id
      and a.review_status = 'verified'
  );
$$;

revoke all on function public.is_verified_professional(uuid) from public, anon;
grant execute on function public.is_verified_professional(uuid) to authenticated;

drop policy if exists "Verified professionals are public" on public.professional_profiles;
create policy "Verified professionals are public" on public.professional_profiles
  for select to authenticated
  using (public.is_verified_professional(user_id));

drop policy if exists "Availability is visible to signed in users" on public.professional_availability;
create policy "Availability is visible to signed in users" on public.professional_availability
  for select to authenticated
  using (public.is_verified_professional(professional_id));
