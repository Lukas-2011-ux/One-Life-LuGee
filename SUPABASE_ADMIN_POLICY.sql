-- Run this once in Supabase SQL Editor.
-- It grants the administrator account access to list and edit all player saves.
-- Regular players remain limited to their own row.

create policy "Admin can view all player saves"
on public.player_saves
for select
to authenticated
using ((auth.jwt() ->> 'email') = 'lugee2011@gmail.com');

create policy "Admin can update all player saves"
on public.player_saves
for update
to authenticated
using ((auth.jwt() ->> 'email') = 'lugee2011@gmail.com')
with check ((auth.jwt() ->> 'email') = 'lugee2011@gmail.com');
