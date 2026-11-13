create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  focus_duration_minutes integer not null default 25
    check (focus_duration_minutes between 5 and 180),
  short_break_minutes integer not null default 5
    check (short_break_minutes between 1 and 60),
  long_break_minutes integer not null default 15
    check (long_break_minutes between 1 and 90),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.focus_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz,
  status text not null default 'in_progress'
    check (status in ('in_progress', 'completed', 'abandoned')),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);

create index focus_sessions_user_started_at_idx
  on public.focus_sessions (user_id, started_at desc);

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create trigger user_settings_set_updated_at
before update on public.user_settings
for each row execute function public.set_updated_at();

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_name text;
begin
  profile_name := coalesce(
    nullif(left(trim(new.raw_user_meta_data ->> 'display_name'), 80), ''),
    left(split_part(coalesce(new.email, ''), '@', 1), 80)
  );

  insert into public.profiles (id, display_name)
  values (new.id, profile_name);

  insert into public.user_settings (user_id)
  values (new.id);

  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.focus_sessions enable row level security;

revoke all on public.profiles, public.user_settings, public.focus_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.profiles, public.user_settings, public.focus_sessions to authenticated;

create policy "Users can read their own profile"
on public.profiles for select to authenticated
using ((select auth.uid()) = id);

create policy "Users can create their own profile"
on public.profiles for insert to authenticated
with check ((select auth.uid()) = id);

create policy "Users can update their own profile"
on public.profiles for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

create policy "Users can delete their own profile"
on public.profiles for delete to authenticated
using ((select auth.uid()) = id);

create policy "Users can read their own settings"
on public.user_settings for select to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can create their own settings"
on public.user_settings for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "Users can update their own settings"
on public.user_settings for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users can delete their own settings"
on public.user_settings for delete to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can read their own focus sessions"
on public.focus_sessions for select to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can create their own focus sessions"
on public.focus_sessions for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "Users can update their own focus sessions"
on public.focus_sessions for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users can delete their own focus sessions"
on public.focus_sessions for delete to authenticated
using ((select auth.uid()) = user_id);
