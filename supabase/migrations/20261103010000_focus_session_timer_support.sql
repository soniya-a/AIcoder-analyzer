alter table public.focus_sessions
  add column duration_seconds integer not null default 0
  check (duration_seconds >= 0);

with duplicate_active_sessions as (
  select
    id,
    row_number() over (partition by user_id order by started_at, id) as session_number
  from public.focus_sessions
  where status = 'in_progress'
)
update public.focus_sessions as sessions
set status = 'abandoned',
    ended_at = coalesce(sessions.ended_at, now())
from duplicate_active_sessions as duplicates
where sessions.id = duplicates.id
  and duplicates.session_number > 1;

create unique index focus_sessions_one_active_per_user_idx
  on public.focus_sessions (user_id)
  where status = 'in_progress';
