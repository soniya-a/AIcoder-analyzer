create table public.coding_mode_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default false,
  permitted_sites jsonb not null default '[]'::jsonb
    check (
      jsonb_typeof(permitted_sites) = 'array'
      and jsonb_array_length(permitted_sites) <= 80
    ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger coding_mode_settings_set_updated_at
before update on public.coding_mode_settings
for each row execute function public.set_updated_at();

alter table public.coding_mode_settings enable row level security;

revoke all on public.coding_mode_settings from public, anon, authenticated;
grant select, insert, update, delete on public.coding_mode_settings to authenticated;

create policy "Users can read their own coding mode settings"
on public.coding_mode_settings for select to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can create their own coding mode settings"
on public.coding_mode_settings for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "Users can update their own coding mode settings"
on public.coding_mode_settings for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users can delete their own coding mode settings"
on public.coding_mode_settings for delete to authenticated
using ((select auth.uid()) = user_id);
