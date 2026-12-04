-- Allow an authenticated owner to remove only photographs stored in their own UUID folder.
-- This supports account/listing deletion and replacement of a user's own photos.
drop policy if exists cerca_photo_owner_delete on storage.objects;
create policy cerca_photo_owner_delete
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'cerca-business-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
