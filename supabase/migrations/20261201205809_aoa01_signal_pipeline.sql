-- FDY-377 · AOA-01 · Signal Pipeline Agent v1.0 — data side.
-- Spec: Linear FDY-377 (parent FDY-375), runs on the AOA-00 platform (FDY-376).
--
-- Measured 2026-12-01 14:55 CT before writing this (premises corrected):
--  * Q2's premise ("the failure counter is frozen") is FALSE. source-poller v1.9
--    already increments consecutive_failures and sets status='error' at 5 strikes.
--    The counter barely moves because ~7,000 of 9,626 active poller sources are
--    never REACHED: the run lane processes ~1,300–1,850/day (80 per hourly run,
--    runs finishing in 35–60 s of a 95 s budget) against a cadence demand of
--    ~2,490/day (1,304 daily + 8,280 weekly / 7). 7,001 sources were due.
--    → this file adds a second run at :42 (capacity 1,920 → 3,840/day).
--  * Q1 can't use expected_cadence as-is: NULL on 9,609 of 9,626 poller rows.
--    The `cadence` text column is populated → fn_effective_cadence() derives it
--    (expected_cadence wins when set). expected_cadence itself is NOT backfilled:
--    fn_ingest_staleness_check and jw_scoring_freshness_check read it.
--  * Q4's last_downstream_at is set on 4 active rows → impact order falls back to
--    last_artifact_at (recent artifact producers first).
--  * Q5 sees only the 2,743 active rows tagged with idf_subdomains.
--
-- Also patches the AOA-00 scheduler: a disabled agent's schedules roll forward
-- without enqueueing (no pile-up of hourly events while an agent is in Build),
-- and its follow-ups wait. Patched from the deployed body with an asserted
-- replace() (repo rule).
--
-- Rollback: docs/aoa01/rollback.sql.

begin;

-- ───────────── health model (Q1) ─────────────

create or replace function public.fn_effective_cadence(p_cadence text, p_expected interval)
returns interval language sql immutable set search_path = public as $$
  select coalesce(p_expected, case lower(coalesce(p_cadence, ''))
    when 'hourly'    then interval '1 hour'
    when 'daily'     then interval '1 day'
    when 'weekly'    then interval '7 days'
    when 'monthly'   then interval '1 month'
    when 'quarterly' then interval '3 months'
    when 'annual'    then interval '1 year'
    else null end)   -- event_driven / archival_refresh / unknown: no cadence, health not judged
$$;

create view public.v_source_health with (security_invoker = true) as
select s.source_key, s.name, s.fetcher, s.subsystem, s.status, s.cadence,
       public.fn_effective_cadence(s.cadence, s.expected_cadence) as effective_cadence,
       s.feed_url, s.access_method, s.last_fetch_at, s.last_ok_at, s.last_artifact_at, s.last_downstream_at,
       s.consecutive_failures, s.idf_domains, s.idf_subdomains, s.updated_at,
       case
         when s.status = 'error' then 'error'
         when s.consecutive_failures >= 3 then 'failing'
         when public.fn_effective_cadence(s.cadence, s.expected_cadence) is null then 'unknown_cadence'
         -- Q1-A: last_ok_at within cadence + one cadence of grace
         when s.last_ok_at > now() - 2 * public.fn_effective_cadence(s.cadence, s.expected_cadence) then 'healthy'
         else 'stale'
       end as health,
       (s.last_fetch_at is null or s.last_fetch_at < now() - public.fn_effective_cadence(s.cadence, s.expected_cadence)) as due,
       -- Q4-A with the measured fallback: downstream use, then recent artifact production
       row_number() over (order by s.last_downstream_at desc nulls last, s.last_artifact_at desc nulls last, s.source_key) as impact_rank
from public.source_registry s
where s.status in ('active', 'error');

-- Q5-A: ≥2 healthy feeds per active IDF subdomain
create view public.v_idf_subdomain_feed_health with (security_invoker = true) as
select d.subdomain_code, d.domain_code, d.display_name,
       count(h.source_key) filter (where h.health = 'healthy') as healthy_feeds,
       count(h.source_key) as tagged_feeds,
       count(h.source_key) filter (where h.health = 'healthy') < 2 as below_floor
from public.faraday_subdomains d
left join public.v_source_health h on d.subdomain_code = any (h.idf_subdomains)
where d.active
group by d.subdomain_code, d.domain_code, d.display_name;

-- ───────────── sweep history (the outcome measure's time series) ─────────────

create table public.signal_pipeline_sweeps (
  id                     bigint generated always as identity primary key,
  swept_at               timestamptz not null default now(),
  run_id                 uuid references public.agent_runs(id),
  sources                int not null,      -- status active|error
  with_cadence           int not null,
  healthy                int not null,
  stale                  int not null,
  failing                int not null,
  errored                int not null,
  unknown_cadence        int not null,
  due_now                int not null,
  fresh_pct              numeric(5,2),      -- healthy / with_cadence (FDY-377 outcome measure)
  subdomains_active      int not null,
  subdomains_below_floor int not null,
  poller_runs_24h        int,
  poller_processed_24h   int,
  new_errors             int not null default 0,
  anomalies              jsonb not null default '[]',
  top_stale              jsonb not null default '[]'   -- top 10 by impact (Q7 digest input)
);
create index signal_pipeline_sweeps_at on public.signal_pipeline_sweeps (swept_at desc);
alter table public.signal_pipeline_sweeps enable row level security;
revoke all on public.signal_pipeline_sweeps from anon, authenticated;
grant select, insert on public.signal_pipeline_sweeps to service_role;

-- Deterministic hourly sweep (routing rung: code). Records one row, returns it
-- plus anomalies vs the previous sweep. Anomalies are what wake a model.
create or replace function public.fn_signal_pipeline_sweep(p_run uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  prev public.signal_pipeline_sweeps;
  cur  public.signal_pipeline_sweeps;
  v_anoms jsonb := '[]';
begin
  select * into prev from public.signal_pipeline_sweeps order by swept_at desc limit 1;

  insert into public.signal_pipeline_sweeps (run_id, sources, with_cadence, healthy, stale, failing, errored, unknown_cadence,
      due_now, fresh_pct, subdomains_active, subdomains_below_floor, poller_runs_24h, poller_processed_24h, new_errors, top_stale)
  select p_run,
         count(*), count(*) filter (where effective_cadence is not null),
         count(*) filter (where health = 'healthy'), count(*) filter (where health = 'stale'),
         count(*) filter (where health = 'failing'), count(*) filter (where health = 'error'),
         count(*) filter (where health = 'unknown_cadence'),
         count(*) filter (where status = 'active' and due),
         round(100.0 * count(*) filter (where health = 'healthy') / nullif(count(*) filter (where effective_cadence is not null), 0), 2),
         (select count(*) from public.v_idf_subdomain_feed_health),
         (select count(*) from public.v_idf_subdomain_feed_health where below_floor),
         (select count(*) from public.automation_health_log where crawler_id like 'source-poller%' and notes like 'mode=run%' and run_started_at > now() - interval '24 hours'),
         (select coalesce(sum((regexp_match(notes, 'processed=(\d+)'))[1]::int), 0) from public.automation_health_log
           where crawler_id like 'source-poller%' and notes like 'mode=run%' and run_started_at > now() - interval '24 hours'),
         (select count(*) from public.source_registry where status = 'error' and updated_at > coalesce(prev.swept_at, now() - interval '1 hour')),
         coalesce((select jsonb_agg(t order by t.impact_rank) from (
            select source_key, name, health, cadence, last_ok_at, last_artifact_at, consecutive_failures, impact_rank
            from public.v_source_health where health in ('stale', 'failing', 'error') order by impact_rank limit 10) t), '[]')
  from public.v_source_health
  returning * into cur;

  if prev.id is not null and cur.fresh_pct is not null and prev.fresh_pct is not null and cur.fresh_pct <= prev.fresh_pct - 5 then
    v_anoms := v_anoms || jsonb_build_object('kind', 'freshness_drop', 'from', prev.fresh_pct, 'to', cur.fresh_pct);
  end if;
  if cur.new_errors > 0 then
    v_anoms := v_anoms || jsonb_build_object('kind', 'new_errors', 'count', cur.new_errors);
  end if;
  if prev.id is not null and cur.subdomains_below_floor > prev.subdomains_below_floor then
    v_anoms := v_anoms || jsonb_build_object('kind', 'coverage_floor', 'from', prev.subdomains_below_floor, 'to', cur.subdomains_below_floor);
  end if;
  if coalesce(cur.poller_runs_24h, 0) < 12 then
    v_anoms := v_anoms || jsonb_build_object('kind', 'poller_stalled', 'runs_24h', cur.poller_runs_24h);
  end if;
  update public.signal_pipeline_sweeps set anomalies = v_anoms where id = cur.id;

  return to_jsonb(cur) || jsonb_build_object('anomalies', v_anoms,
    'prev_fresh_pct', prev.fresh_pct, 'prev_swept_at', prev.swept_at);
end $$;
revoke all on function public.fn_signal_pipeline_sweep(uuid) from public, anon, authenticated;
grant execute on function public.fn_signal_pipeline_sweep(uuid) to service_role;
revoke all on function public.fn_effective_cadence(text, interval) from public, anon, authenticated;
grant execute on function public.fn_effective_cadence(text, interval) to service_role;
revoke all on public.v_source_health, public.v_idf_subdomain_feed_health from anon, authenticated;
grant select on public.v_source_health, public.v_idf_subdomain_feed_health to service_role;

-- ───────────── events: a fetch failure wakes the agent ─────────────
-- Fires on the transition into "failing" (3 strikes) or into status='error'.
-- Never breaks the writer: an enqueue failure is swallowed (the hourly sweep
-- still counts the row), because the poller must not lose its own update.
create or replace function public.trg_source_registry_signal_pipeline_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.agent_enqueue('signal-pipeline', 'source.failed', new.source_key,
      jsonb_build_object('status', new.status, 'consecutive_failures', new.consecutive_failures,
                         'fetcher', new.fetcher, 'access_method', new.access_method, 'cadence', new.cadence,
                         'feed_url', new.feed_url, 'last_ok_at', new.last_ok_at, 'last_fetch_at', new.last_fetch_at),
      'trigger:source_registry');
  exception when others then
    raise warning 'signal-pipeline enqueue skipped for %: %', new.source_key, sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.trg_source_registry_signal_pipeline_event() from public, anon, authenticated;

create trigger trg_source_registry_signal_pipeline_event
  after update of consecutive_failures, status on public.source_registry
  for each row
  when ((new.consecutive_failures >= 3 and coalesce(old.consecutive_failures, 0) < 3)
        or (new.status = 'error' and old.status is distinct from 'error'))
  execute function public.trg_source_registry_signal_pipeline_event();

-- ───────────── platform patch: timers of disabled agents ─────────────
do $$
declare
  v_def text := pg_get_functiondef('public.agent_platform_tick()'::regprocedure);
  v_old text := $o$  for t in select * from public.agent_timers where status = 'active' and next_due_at <= now()
           order by next_due_at for update skip locked loop$o$;
  v_new text := $n$  -- AOA-01 patch (FDY-377): a disabled agent's schedules roll forward silently; its follow-ups wait.
  update public.agent_timers tm
     set next_due_at = tm.next_due_at + tm.every * (floor(extract(epoch from (now() - tm.next_due_at)) / extract(epoch from tm.every)) + 1)
   where tm.status = 'active' and tm.kind = 'schedule' and tm.next_due_at <= now()
     and not exists (select 1 from public.agent_registry r cross join public.agent_platform_flags f
                      where r.agent_key = tm.agent_key and r.enabled and f.agents_enabled);
  for t in select tm.* from public.agent_timers tm
           join public.agent_registry r on r.agent_key = tm.agent_key
           cross join public.agent_platform_flags f
           where tm.status = 'active' and tm.next_due_at <= now() and r.enabled and f.agents_enabled
           order by tm.next_due_at for update of tm skip locked loop$n$;
begin
  if position(v_old in v_def) = 0 then
    raise exception 'AOA-01 patch: agent_platform_tick body drifted from the AOA-00 source; re-derive before applying';
  end if;
  execute replace(v_def, v_old, v_new);
  if position('AOA-01 patch' in pg_get_functiondef('public.agent_platform_tick()'::regprocedure)) = 0 then
    raise exception 'AOA-01 patch: replace did not take';
  end if;
end $$;
-- CREATE OR REPLACE keeps existing grants; re-assert them anyway.
revoke all on function public.agent_platform_tick() from public, anon, authenticated;
grant execute on function public.agent_platform_tick() to service_role;

-- ───────────── agent config: registry, routing, timers ─────────────
update public.agent_registry set spec_version = 'v1.0' where agent_key = 'signal-pipeline';

insert into public.agent_model_routing
  (agent_key, step, deterministic, model, effort, batch, cache_duration, next_rung_model, next_rung_effort, change_reason)
values
  ('signal-pipeline', 'sweep',           true,  null,                'medium', false, 'none', 'claude-haiku-5-5', 'medium', 'FDY-377 starting table: hourly freshness sweep is SQL; Haiku only on anomalies'),
  ('signal-pipeline', 'classify_failure', false, 'claude-haiku-5-5', 'medium', false, '5m',   'claude-sonnet-5-5', 'medium', 'FDY-377 starting table: Haiku classifies only what the HTTP probe leaves ambiguous'),
  ('signal-pipeline', 'diagnose_fetcher', false, 'claude-sonnet-5-5', 'high',  false, '5m',   'claude-opus-5-5',  'high',   'FDY-377 starting table'),
  ('signal-pipeline', 'coverage_report', false, 'claude-sonnet-5-5', 'medium', false, '5m',   null,               null,     'FDY-377 starting table; batch=false until the Batch API path exists (1 call/day, saving < $0.01/day)'),
  ('signal-pipeline', 'self_review',     false, 'claude-sonnet-5-5', 'medium', false, '5m',   null,               null,     'FDY-377 starting table; batch deferred as for coverage_report');

-- Hourly sweep at :05; daily coverage report at 12:00 UTC (= 06:00 CST; 07:00 CDT
-- in summer — interval schedules don't follow DST).
select public.agent_set_timer('signal-pipeline', 'schedule', 'freshness-sweep',
  date_trunc('hour', now()) + interval '1 hour 5 minutes', interval '1 hour', 'sweep');
select public.agent_set_timer('signal-pipeline', 'schedule', 'coverage-report',
  date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' + interval '1 day 12 hours', interval '1 day', 'coverage_report');

-- ───────────── throughput: second poller run (root cause of the staleness) ─────────────
select cron.schedule('source-poller-run-b', '42 * * * *',
  $c$select public.cron_http_post('https://ycadmmngkdhvpcsrcuaq.supabase.co/functions/v1/source-poller', '{"mode":"run","limit":80}'::jsonb, 'cron_caller_token', 150000)$c$);

-- ───────────── gate ─────────────
do $$
begin
  if (select count(*) from public.v_source_health) = 0 then raise exception 'gate: v_source_health empty'; end if;
  if (select count(*) from public.agent_model_routing where agent_key = 'signal-pipeline') <> 5 then raise exception 'gate: routing rows'; end if;
  if (select count(*) from public.agent_timers where agent_key = 'signal-pipeline' and status = 'active') <> 2 then raise exception 'gate: timers'; end if;
  if (select enabled from public.agent_registry where agent_key = 'signal-pipeline') then raise exception 'gate: agent must stay disabled'; end if;
  if has_table_privilege('anon', 'public.signal_pipeline_sweeps', 'select') or has_table_privilege('anon', 'public.v_source_health', 'select') then
    raise exception 'gate: anon can read signal pipeline objects'; end if;
end $$;

commit;
