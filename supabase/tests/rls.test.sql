begin;

insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
values
  (
    null,
    '00000000-0000-4000-8000-000000000101',
    'authenticated',
    'authenticated',
    'rls-test-a@example.invalid',
    '',
    now(),
    '{}'::jsonb,
    '{"display_name":"RLS test A"}'::jsonb,
    now(),
    now()
  ),
  (
    null,
    '00000000-0000-4000-8000-000000000102',
    'authenticated',
    'authenticated',
    'rls-test-b@example.invalid',
    '',
    now(),
    '{}'::jsonb,
    '{"display_name":"RLS test B"}'::jsonb,
    now(),
    now()
  );

insert into public.focus_sessions (user_id, started_at, ended_at, status)
values
  ('00000000-0000-4000-8000-000000000101', now(), now(), 'completed'),
  ('00000000-0000-4000-8000-000000000102', now(), now(), 'completed');

insert into public.coding_mode_settings (user_id, enabled, permitted_sites)
values
  (
    '00000000-0000-4000-8000-000000000101',
    true,
    '[{"id":"github","domain":"github.com","enabled":true}]'::jsonb
  ),
  (
    '00000000-0000-4000-8000-000000000102',
    false,
    '[{"id":"docs","domain":"developer.mozilla.org","enabled":true}]'::jsonb
  );

insert into public.distraction_blocker_settings (user_id, enabled, categories, custom_sites)
values
  (
    '00000000-0000-4000-8000-000000000101',
    true,
    '[{"id":"social-media","label":"Social Media","sites":[{"id":"facebook","domain":"facebook.com","enabled":true}]}]'::jsonb,
    '[]'::jsonb
  ),
  (
    '00000000-0000-4000-8000-000000000102',
    false,
    '[{"id":"social-media","label":"Social Media","sites":[{"id":"facebook","domain":"facebook.com","enabled":false}]}]'::jsonb,
    '[]'::jsonb
  );

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000101', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000101","role":"authenticated"}',
  true
);

do $$
declare
  changed_rows integer;
  actual_state text;
  active_session_id uuid;
begin
  if (select count(*) from public.profiles) <> 1 then
    raise exception 'Profile SELECT policy did not isolate user A';
  end if;
  if (select count(*) from public.user_settings) <> 1 then
    raise exception 'Settings SELECT policy did not isolate user A';
  end if;
  if (select count(*) from public.focus_sessions) <> 1 then
    raise exception 'Focus session SELECT policy did not isolate user A';
  end if;
  if (select count(*) from public.coding_mode_settings) <> 1 then
    raise exception 'Coding Mode SELECT policy did not isolate user A';
  end if;
  if (select count(*) from public.distraction_blocker_settings) <> 1 then
    raise exception 'Distraction Blocker SELECT policy did not isolate user A';
  end if;
  update public.coding_mode_settings
  set enabled = false,
      permitted_sites = '[{"id":"mdn","domain":"developer.mozilla.org","enabled":true}]'::jsonb
  where user_id = '00000000-0000-4000-8000-000000000101';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 1 then raise exception 'Owner could not update Coding Mode settings'; end if;
  update public.distraction_blocker_settings
  set enabled = false,
      custom_sites = '[{"id":"custom-example","domain":"example.com","enabled":true}]'::jsonb
  where user_id = '00000000-0000-4000-8000-000000000101';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 1 then raise exception 'Owner could not update Distraction Blocker settings'; end if;

  insert into public.focus_sessions (
    user_id,
    started_at,
    status,
    policy_version,
    policy_hash,
    policy_snapshot,
    enforcement_mode
  )
  values (
    '00000000-0000-4000-8000-000000000101',
    now(),
    'in_progress',
    1,
    'sha256:test-policy-hash-1',
    '{"defaultDeny":true,"permittedDomains":["github.com"]}'::jsonb,
    'strict_enforced'
  )
  returning id into active_session_id;

  -- Verify policy_hash immutability trigger on active focus_sessions
  begin
    update public.focus_sessions
    set policy_hash = 'sha256:mutated-hash'
    where id = active_session_id;
    raise exception using errcode = 'P0001', message = 'Mutating policy_hash unexpectedly succeeded';
  exception when check_violation then
    null;
  end;

  -- Verify evidence inserts for user A
  insert into public.focus_monitoring_events (
    user_id, session_id, seq_no, event_type, policy_version, source_component, duration_ms
  ) values (
    '00000000-0000-4000-8000-000000000101',
    active_session_id,
    1,
    'owner_verified',
    1,
    'mediapipe_camera',
    1000
  );

  insert into public.focus_block_events (
    user_id, session_id, seq_no, event_type, target_type, target_identifier, enforcement_action, policy_version, source_component
  ) values (
    '00000000-0000-4000-8000-000000000101',
    active_session_id,
    1,
    'website_blocked',
    'website',
    'instagram.com',
    'blocked_dnr',
    1,
    'chrome_extension'
  );

  insert into public.focus_agent_health (
    user_id, session_id, seq_no, event_type, service_version, extension_connected, active_enforcement_layers, monotonic_uptime_ms
  ) values (
    '00000000-0000-4000-8000-000000000101',
    active_session_id,
    1,
    'service_heartbeat',
    '1.0.0',
    true,
    array['chrome_dnr', 'browser_policy_hkcu'],
    5000
  );

  insert into public.focus_tamper_events (
    user_id, session_id, seq_no, event_type, severity, description, policy_version, source_component
  ) values (
    '00000000-0000-4000-8000-000000000101',
    active_session_id,
    1,
    'policy_mutation_attempt',
    'warning',
    'Rejected attempt to mutate active policy during locked session.',
    1,
    'windows_service'
  );

  insert into public.focus_session_summaries (
    session_id, user_id, started_at, ended_at, status, policy_version, policy_hash, policy_snapshot,
    total_duration_seconds, verified_focused_seconds, monitoring_interrupted_seconds,
    website_block_count, application_block_count, tamper_event_count, insufficient_monitoring_data,
    focus_percentage, star_rating, enforcement_layers_used
  ) values (
    active_session_id,
    '00000000-0000-4000-8000-000000000101',
    now() - interval '75 seconds',
    now(),
    'completed',
    1,
    'sha256:test-policy-hash-1',
    '{"defaultDeny":true}'::jsonb,
    75,
    68,
    0,
    1,
    0,
    1,
    false,
    90.67,
    5,
    array['chrome_dnr', 'browser_policy_hkcu']
  );

  if (select count(*) from public.focus_monitoring_events) <> 1 then
    raise exception 'focus_monitoring_events SELECT did not return user A event';
  end if;
  if (select count(*) from public.focus_block_events) <> 1 then
    raise exception 'focus_block_events SELECT did not return user A event';
  end if;
  if (select count(*) from public.focus_agent_health) <> 1 then
    raise exception 'focus_agent_health SELECT did not return user A event';
  end if;
  if (select count(*) from public.focus_tamper_events) <> 1 then
    raise exception 'focus_tamper_events SELECT did not return user A event';
  end if;
  if (select count(*) from public.focus_session_summaries) <> 1 then
    raise exception 'focus_session_summaries SELECT did not return user A summary';
  end if;

  update public.focus_sessions
  set duration_seconds = 42
  where id = active_session_id
    and user_id = '00000000-0000-4000-8000-000000000101'
    and status = 'in_progress';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 1 then raise exception 'Owner could not save paused focus time'; end if;

  begin
    insert into public.focus_sessions (user_id, started_at, status)
    values ('00000000-0000-4000-8000-000000000101', now(), 'in_progress');
    raise exception using errcode = 'P0001', message = 'Second active session unexpectedly succeeded';
  exception when unique_violation then
    null;
  end;

  update public.focus_sessions
  set status = 'completed',
      ended_at = now(),
      duration_seconds = 75,
      focused_seconds = 68,
      distracted_seconds = 5,
      not_detected_seconds = 2,
      unavailable_seconds = 0,
      identity_alert_count = 0,
      blocked_attempt_count = 0,
      focus_percentage = 90.67,
      star_rating = 5
  where id = active_session_id
    and user_id = '00000000-0000-4000-8000-000000000101'
    and status = 'in_progress';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 1 then raise exception 'Owner could not complete focus session'; end if;

  begin
    insert into public.profiles (id, display_name)
    values ('00000000-0000-4000-8000-000000000102', 'Cross-user write');
    raise exception using errcode = 'P0001', message = 'Profile INSERT unexpectedly succeeded';
  exception when others then
    get stacked diagnostics actual_state = returned_sqlstate;
    if actual_state <> '42501' then
      raise exception 'Profile INSERT did not fail with RLS permission error (SQLSTATE %)', actual_state;
    end if;
  end;

  begin
    insert into public.user_settings (user_id)
    values ('00000000-0000-4000-8000-000000000102');
    raise exception using errcode = 'P0001', message = 'Settings INSERT unexpectedly succeeded';
  exception when others then
    get stacked diagnostics actual_state = returned_sqlstate;
    if actual_state <> '42501' then
      raise exception 'Settings INSERT did not fail with RLS permission error (SQLSTATE %)', actual_state;
    end if;
  end;

  begin
    insert into public.focus_sessions (user_id, started_at)
    values ('00000000-0000-4000-8000-000000000102', now());
    raise exception using errcode = 'P0001', message = 'Focus session INSERT unexpectedly succeeded';
  exception when others then
    get stacked diagnostics actual_state = returned_sqlstate;
    if actual_state <> '42501' then
      raise exception 'Focus session INSERT did not fail with RLS permission error (SQLSTATE %)', actual_state;
    end if;
  end;

  begin
    insert into public.coding_mode_settings (user_id, enabled)
    values ('00000000-0000-4000-8000-000000000102', true);
    raise exception using errcode = 'P0001', message = 'Coding Mode INSERT unexpectedly succeeded';
  exception when others then
    get stacked diagnostics actual_state = returned_sqlstate;
    if actual_state <> '42501' then
      raise exception 'Coding Mode INSERT did not fail with RLS permission error (SQLSTATE %)', actual_state;
    end if;
  end;

  begin
    insert into public.distraction_blocker_settings (user_id, enabled)
    values ('00000000-0000-4000-8000-000000000102', true);
    raise exception using errcode = 'P0001', message = 'Distraction Blocker INSERT unexpectedly succeeded';
  exception when others then
    get stacked diagnostics actual_state = returned_sqlstate;
    if actual_state <> '42501' then
      raise exception 'Distraction Blocker INSERT did not fail with RLS permission error (SQLSTATE %)', actual_state;
    end if;
  end;

  update public.profiles
  set display_name = 'Unauthorized change'
  where id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Profile UPDATE crossed user boundary'; end if;

  update public.user_settings
  set focus_duration_minutes = 40
  where user_id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Settings UPDATE crossed user boundary'; end if;

  update public.focus_sessions
  set status = 'abandoned'
  where user_id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Focus session UPDATE crossed user boundary'; end if;

  delete from public.profiles
  where id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Profile DELETE crossed user boundary'; end if;

  delete from public.user_settings
  where user_id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Settings DELETE crossed user boundary'; end if;

  delete from public.focus_sessions
  where user_id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Focus session DELETE crossed user boundary'; end if;
  update public.coding_mode_settings
  set enabled = true
  where user_id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Coding Mode UPDATE crossed user boundary'; end if;
  update public.distraction_blocker_settings
  set enabled = true
  where user_id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Distraction Blocker UPDATE crossed user boundary'; end if;

  delete from public.coding_mode_settings
  where user_id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Coding Mode DELETE crossed user boundary'; end if;
  delete from public.distraction_blocker_settings
  where user_id = '00000000-0000-4000-8000-000000000102';
  get diagnostics changed_rows = row_count;
  if changed_rows <> 0 then raise exception 'Distraction Blocker DELETE crossed user boundary'; end if;

  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000102', true);
  perform set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-4000-8000-000000000102","role":"authenticated"}',
    true
  );

  if (select count(*) from public.profiles) <> 1 then
    raise exception 'Profile SELECT policy did not isolate user B';
  end if;
  if (select count(*) from public.user_settings) <> 1 then
    raise exception 'Settings SELECT policy did not isolate user B';
  end if;
  if (select count(*) from public.focus_sessions) <> 1 then
    raise exception 'Focus session SELECT policy did not isolate user B';
  end if;
  if (select count(*) from public.coding_mode_settings) <> 1 then
    raise exception 'Coding Mode SELECT policy did not isolate user B';
  end if;
  if (select count(*) from public.distraction_blocker_settings) <> 1 then
    raise exception 'Distraction Blocker SELECT policy did not isolate user B';
  end if;
end;
$$;

rollback;
