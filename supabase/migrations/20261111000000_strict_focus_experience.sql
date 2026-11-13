-- Additive migration for Strict Focus Experience:
-- 1. Ensures coding_mode_settings and distraction_blocker_settings exist with RLS
-- 2. Adds persistent onboarding and camera consent columns to user_settings
-- 3. Adds per-session telemetry, deterministic focus score, and star reward columns to focus_sessions
-- 4. Enforces server-side timestamp and single-reward integrity via triggers

create table if not exists public.coding_mode_settings (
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

drop trigger if exists coding_mode_settings_set_updated_at on public.coding_mode_settings;
create trigger coding_mode_settings_set_updated_at
before update on public.coding_mode_settings
for each row execute function public.set_updated_at();

alter table public.coding_mode_settings enable row level security;
revoke all on public.coding_mode_settings from public, anon, authenticated;
grant select, insert, update, delete on public.coding_mode_settings to authenticated;

drop policy if exists "Users can read their own coding mode settings" on public.coding_mode_settings;
create policy "Users can read their own coding mode settings"
on public.coding_mode_settings for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own coding mode settings" on public.coding_mode_settings;
create policy "Users can create their own coding mode settings"
on public.coding_mode_settings for insert to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own coding mode settings" on public.coding_mode_settings;
create policy "Users can update their own coding mode settings"
on public.coding_mode_settings for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own coding mode settings" on public.coding_mode_settings;
create policy "Users can delete their own coding mode settings"
on public.coding_mode_settings for delete to authenticated
using ((select auth.uid()) = user_id);

create table if not exists public.distraction_blocker_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default true,
  categories jsonb not null default '[]'::jsonb
    check (jsonb_typeof(categories) = 'array' and jsonb_array_length(categories) <= 4),
  custom_sites jsonb not null default '[]'::jsonb
    check (jsonb_typeof(custom_sites) = 'array' and jsonb_array_length(custom_sites) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists distraction_blocker_settings_set_updated_at on public.distraction_blocker_settings;
create trigger distraction_blocker_settings_set_updated_at
before update on public.distraction_blocker_settings
for each row execute function public.set_updated_at();

alter table public.distraction_blocker_settings enable row level security;
revoke all on public.distraction_blocker_settings from public, anon, authenticated;
grant select, insert, update, delete on public.distraction_blocker_settings to authenticated;

drop policy if exists "Users can read their own distraction blocker settings" on public.distraction_blocker_settings;
create policy "Users can read their own distraction blocker settings"
on public.distraction_blocker_settings for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own distraction blocker settings" on public.distraction_blocker_settings;
create policy "Users can create their own distraction blocker settings"
on public.distraction_blocker_settings for insert to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own distraction blocker settings" on public.distraction_blocker_settings;
create policy "Users can update their own distraction blocker settings"
on public.distraction_blocker_settings for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own distraction blocker settings" on public.distraction_blocker_settings;
create policy "Users can delete their own distraction blocker settings"
on public.distraction_blocker_settings for delete to authenticated
using ((select auth.uid()) = user_id);

-- Persistent onboarding and camera consent columns on user_settings
alter table public.user_settings
  add column if not exists onboarding_completed boolean not null default false,
  add column if not exists onboarding_agreed_at timestamptz,
  add column if not exists camera_consent_granted boolean not null default false;

create or replace function public.enforce_user_settings_integrity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.user_id <> old.user_id then
    raise exception 'Cannot reassign user_settings to another user';
  end if;
  if new.onboarding_completed = true and (tg_op = 'INSERT' or old.onboarding_agreed_at is null) then
    new.onboarding_agreed_at = now();
  elsif new.onboarding_completed = false then
    new.onboarding_agreed_at = null;
  elsif tg_op = 'UPDATE' and old.onboarding_agreed_at is not null then
    new.onboarding_agreed_at = old.onboarding_agreed_at;
  end if;
  return new;
end;
$$;

drop trigger if exists user_settings_enforce_integrity on public.user_settings;
create trigger user_settings_enforce_integrity
before insert or update on public.user_settings
for each row execute function public.enforce_user_settings_integrity();

-- Per-session focus telemetry, percentage, and star rewards on focus_sessions
alter table public.focus_sessions
  add column if not exists duration_seconds integer not null default 0 check (duration_seconds >= 0),
  add column if not exists focused_seconds integer not null default 0 check (focused_seconds >= 0),
  add column if not exists distracted_seconds integer not null default 0 check (distracted_seconds >= 0),
  add column if not exists not_detected_seconds integer not null default 0 check (not_detected_seconds >= 0),
  add column if not exists unavailable_seconds integer not null default 0 check (unavailable_seconds >= 0),
  add column if not exists identity_alert_count integer not null default 0 check (identity_alert_count >= 0),
  add column if not exists blocked_attempt_count integer not null default 0 check (blocked_attempt_count >= 0),
  add column if not exists focus_percentage numeric(5,2)
    check (focus_percentage is null or (focus_percentage >= 0 and focus_percentage <= 100)),
  add column if not exists star_rating integer
    check (star_rating is null or (star_rating between 1 and 5)),
  add column if not exists reward_claimed_at timestamptz;

create or replace function public.enforce_focus_session_integrity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id <> old.user_id or new.started_at <> old.started_at then
      raise exception 'Cannot modify immutable focus_session ownership or start timestamp';
    end if;
    if old.status in ('completed', 'abandoned') and new.status = 'in_progress' then
      raise exception 'Cannot reopen a finalized focus session';
    end if;
    if old.reward_claimed_at is not null then
      new.reward_claimed_at = old.reward_claimed_at;
      new.star_rating = old.star_rating;
      new.focus_percentage = old.focus_percentage;
    elsif new.star_rating is not null then
      new.reward_claimed_at = now();
    end if;
  elsif tg_op = 'INSERT' then
    if new.star_rating is not null then
      new.reward_claimed_at = now();
    else
      new.reward_claimed_at = null;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists focus_sessions_enforce_integrity on public.focus_sessions;
create trigger focus_sessions_enforce_integrity
before insert or update on public.focus_sessions
for each row execute function public.enforce_focus_session_integrity();

