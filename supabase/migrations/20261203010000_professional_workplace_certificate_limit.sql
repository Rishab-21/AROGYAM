-- Keep this additive so it can be applied even if the role/appointment migration ran earlier.
alter table public.professional_applications
  add column if not exists workplace text not null default '';
alter table public.professional_profiles
  add column if not exists workplace text not null default '';

-- Storage enforces this server-side as well as the signup form's client-side check.
update storage.buckets
set file_size_limit = 2097151,
    allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp']
where id = 'professional-certificates';
