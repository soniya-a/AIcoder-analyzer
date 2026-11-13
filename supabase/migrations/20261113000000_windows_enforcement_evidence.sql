-- Additive migration for AI Coder Analyzer Windows Security & Enforcement Engine:
-- 1. Enhances focus_sessions with immutable policy snapshot, hash, version, and interruption/tamper counters
-- 2. Creates append-only evidence tables with RLS and per-session sequence numbers:
--    - public.focus_monitoring_events
--    - public.focus_block_events
--    - public.focus_agent_health
--    - public.focus_tamper_events
--    - public.focus_session_summaries
-- 3. Adds blocked_applications configuration to public.distraction_blocker_settings

alter table public.distraction_blocker_settings
  add column if not exists blocked_applications jsonb not null default '[]'::jsonb
    check (jsonb_typeof(blocked_applications) = 'array' and jsonb_array_length(blocked_applications) <= 80);

alter table public.focus_sessions
  add column if not exists policy_version integer not null default 1 check (policy_version >= 1),
  add column if not exists policy_hash text,
  add column if not exists policy_snapshot jsonb,
  add column if not exists interrupted_seconds integer not null default 0 check (interrupted_seconds >= 0),
  add column if not exists app_block_count integer not null default 0 check (app_block_count >= 0),
  add column if not exists tamper_event_count integer not null default 0 check (tamper_event_count >= 0),
  add column if not exists enforcement_mode text not null default 'extension_only'
    check (enforcement_mode in ('extension_only', 'windows_service_standard', 'windows_service_admin'));

create or replace function public.enforce_focus_session_policy_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.policy_hash is not null and new.policy_hash is distinct from old.policy_hash then
      raise exception 'Cannot modify immutable focus_session policy_hash after session start';
    end if;
    if old.policy_snapshot is not null and new.policy_snapshot is distinct from old.policy_snapshot then
      raise exception 'Cannot modify immutable focus_session policy_snapshot after session start';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists focus_sessions_enforce_policy_immutability on public.focus_sessions;
create trigger focus_sessions_enforce_policy_immutability
before update on public.focus_sessions
for each row execute function public.enforce_focus_session_policy_immutability();

-- 1. focus_monitoring_events
create table if not exists public.focus_monitoring_events (
  event_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.focus_sessions (id) on delete cascade,
  seq_no integer not null check (seq_no >= 1),
  event_type text not null check (
    event_type in (
      'monitoring_started',
      'state_transition',
      'owner_verified',
      'looking_away',
      'no_face',
      'unknown_person_detected',
      'camera_unavailable',
      'monitoring_interrupted',
      'monitoring_resumed',
      'monitoring_stopped'
    )
  ),
  previous_state text,
  current_state text,
  confidence_score numeric(5,4),
  details jsonb not null default '{}'::jsonb,
  policy_version integer not null default 1 check (policy_version >= 1),
  source_component text not null default 'camera_monitor',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (session_id, source_component, seq_no)
);

create index if not exists focus_monitoring_events_user_session_idx
  on public.focus_monitoring_events (user_id, session_id, seq_no);

alter table public.focus_monitoring_events enable row level security;
revoke all on public.focus_monitoring_events from public, anon, authenticated;
grant select, insert on public.focus_monitoring_events to authenticated;

drop policy if exists "Users can read their own monitoring events" on public.focus_monitoring_events;
create policy "Users can read their own monitoring events"
on public.focus_monitoring_events for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own monitoring events" on public.focus_monitoring_events;
create policy "Users can insert their own monitoring events"
on public.focus_monitoring_events for insert to authenticated
with check ((select auth.uid()) = user_id);

-- 2. focus_block_events
create table if not exists public.focus_block_events (
  event_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.focus_sessions (id) on delete cascade,
  seq_no integer not null check (seq_no >= 1),
  event_type text not null check (event_type in ('website_blocked', 'application_blocked')),
  target_value text not null check (char_length(target_value) between 1 and 255),
  executable_path text,
  enforcement_layer text not null check (
    enforcement_layer in (
      'chrome_dnr',
      'browser_policy',
      'hosts_dns',
      'process_watcher',
      'app_control_policy',
      'firewall_rule'
    )
  ),
  action_taken text not null check (
    action_taken in ('blocked_navigation', 'detected_only', 'wm_close', 'terminated', 'policy_blocked')
  ),
  policy_version integer not null default 1 check (policy_version >= 1),
  source_component text not null default 'windows_enforcer',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (session_id, source_component, seq_no)
);

create index if not exists focus_block_events_user_session_idx
  on public.focus_block_events (user_id, session_id, seq_no);

alter table public.focus_block_events enable row level security;
revoke all on public.focus_block_events from public, anon, authenticated;
grant select, insert on public.focus_block_events to authenticated;

drop policy if exists "Users can read their own block events" on public.focus_block_events;
create policy "Users can read their own block events"
on public.focus_block_events for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own block events" on public.focus_block_events;
create policy "Users can insert their own block events"
on public.focus_block_events for insert to authenticated
with check ((select auth.uid()) = user_id);

-- 3. focus_agent_health
create table if not exists public.focus_agent_health (
  event_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.focus_sessions (id) on delete cascade,
  seq_no integer not null check (seq_no >= 1),
  event_type text not null check (
    event_type in ('heartbeat', 'service_started', 'service_recovered', 'extension_status_changed')
  ),
  service_running boolean not null default false,
  extension_connected boolean not null default false,
  website_enforcement_active boolean not null default false,
  app_enforcement_active boolean not null default false,
  active_rule_count integer not null default 0 check (active_rule_count >= 0),
  monotonic_uptime_ms bigint not null default 0 check (monotonic_uptime_ms >= 0),
  policy_version integer not null default 1 check (policy_version >= 1),
  source_component text not null default 'windows_enforcer',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (session_id, source_component, seq_no)
);

create index if not exists focus_agent_health_user_session_idx
  on public.focus_agent_health (user_id, session_id, seq_no);

alter table public.focus_agent_health enable row level security;
revoke all on public.focus_agent_health from public, anon, authenticated;
grant select, insert on public.focus_agent_health to authenticated;

drop policy if exists "Users can read their own agent health events" on public.focus_agent_health;
create policy "Users can read their own agent health events"
on public.focus_agent_health for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own agent health events" on public.focus_agent_health;
create policy "Users can insert their own agent health events"
on public.focus_agent_health for insert to authenticated
with check ((select auth.uid()) = user_id);

-- 4. focus_tamper_events
create table if not exists public.focus_tamper_events (
  event_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.focus_sessions (id) on delete cascade,
  seq_no integer not null check (seq_no >= 1),
  event_type text not null check (
    event_type in (
      'policy_mutation_attempt',
      'hosts_file_modified',
      'registry_policy_modified',
      'extension_disconnected',
      'service_termination_attempt',
      'clock_manipulation_detected',
      'deliberate_emergency_recovery'
    )
  ),
  severity text not null check (severity in ('warning', 'high', 'critical')),
  details jsonb not null default '{}'::jsonb,
  policy_version integer not null default 1 check (policy_version >= 1),
  source_component text not null default 'windows_enforcer',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (session_id, source_component, seq_no)
);

create index if not exists focus_tamper_events_user_session_idx
  on public.focus_tamper_events (user_id, session_id, seq_no);

alter table public.focus_tamper_events enable row level security;
revoke all on public.focus_tamper_events from public, anon, authenticated;
grant select, insert on public.focus_tamper_events to authenticated;

drop policy if exists "Users can read their own tamper events" on public.focus_tamper_events;
create policy "Users can read their own tamper events"
on public.focus_tamper_events for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own tamper events" on public.focus_tamper_events;
create policy "Users can insert their own tamper events"
on public.focus_tamper_events for insert to authenticated
with check ((select auth.uid()) = user_id);

-- 5. focus_session_summaries
create table if not exists public.focus_session_summaries (
  session_id uuid primary key references public.focus_sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  event_id uuid not null unique,
  policy_version integer not null default 1 check (policy_version >= 1),
  policy_hash text not null,
  total_duration_seconds integer not null default 0 check (total_duration_seconds >= 0),
  focused_seconds integer not null default 0 check (focused_seconds >= 0),
  distracted_seconds integer not null default 0 check (distracted_seconds >= 0),
  not_detected_seconds integer not null default 0 check (not_detected_seconds >= 0),
  unavailable_seconds integer not null default 0 check (unavailable_seconds >= 0),
  interrupted_seconds integer not null default 0 check (interrupted_seconds >= 0),
  identity_alert_count integer not null default 0 check (identity_alert_count >= 0),
  website_block_count integer not null default 0 check (website_block_count >= 0),
  app_block_count integer not null default 0 check (app_block_count >= 0),
  tamper_event_count integer not null default 0 check (tamper_event_count >= 0),
  missing_sequence_gaps integer not null default 0 check (missing_sequence_gaps >= 0),
  is_insufficient_data boolean not null default false,
  focus_percentage numeric(5,2)
    check (focus_percentage is null or (focus_percentage >= 0 and focus_percentage <= 100)),
  star_rating integer
    check (star_rating is null or (star_rating between 1 and 5)),
  recommendations jsonb not null default '[]'::jsonb,
  source_component text not null default 'session_scorer',
  completed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.focus_session_summaries enable row level security;
revoke all on public.focus_session_summaries from public, anon, authenticated;
grant select, insert, update on public.focus_session_summaries to authenticated;

drop policy if exists "Users can read their own session summaries" on public.focus_session_summaries;
create policy "Users can read their own session summaries"
on public.focus_session_summaries for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own session summaries" on public.focus_session_summaries;
create policy "Users can insert their own session summaries"
on public.focus_session_summaries for insert to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own session summaries" on public.focus_session_summaries;
create policy "Users can update their own session summaries"
on public.focus_session_summaries for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

