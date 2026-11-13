create table public.distraction_blocker_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default false,
  categories jsonb not null default '[]'::jsonb
    check (jsonb_typeof(categories) = 'array' and jsonb_array_length(categories) <= 4),
  custom_sites jsonb not null default '[]'::jsonb
    check (jsonb_typeof(custom_sites) = 'array' and jsonb_array_length(custom_sites) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger distraction_blocker_settings_set_updated_at
before update on public.distraction_blocker_settings
for each row execute function public.set_updated_at();

alter table public.distraction_blocker_settings enable row level security;

revoke all on public.distraction_blocker_settings from public, anon, authenticated;
grant select, insert, update, delete on public.distraction_blocker_settings to authenticated;

create policy "Users can read their own distraction blocker settings"
on public.distraction_blocker_settings for select to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can create their own distraction blocker settings"
on public.distraction_blocker_settings for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "Users can update their own distraction blocker settings"
on public.distraction_blocker_settings for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users can delete their own distraction blocker settings"
on public.distraction_blocker_settings for delete to authenticated
using ((select auth.uid()) = user_id);
