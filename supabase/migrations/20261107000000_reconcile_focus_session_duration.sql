alter table public.focus_sessions
  add column if not exists duration_seconds integer not null default 0
  check (duration_seconds >= 0);
