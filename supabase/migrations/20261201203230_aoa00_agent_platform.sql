-- FDY-376 · AOA-00 · Agent Platform v1.0 — the five primitives (inbox, timers,
-- memory, permissions, outbox) plus the run ledger, cost ledger, model routing,
-- registry and kill switch that every always-on agent runs on.
--
-- Spec: Linear FDY-376 (platform) under FDY-375 (Always On Faraday Agents).
-- Spec answers applied (✅ defaults): P1-A pg_cron every minute · P2-B dedupe on
-- (agent, event_type, normalized_key) · P3-B 15-min lease + heartbeat · P9-B cost
-- computed at write time from the price row in effect · P11-B warn 80 / pause 100,
-- resume is an approval · P12-A starting budgets · P13-B routing in data ·
-- P14-B escalate one rung, max 2 per step per run · S6-B approvals end the run ·
-- S10-B per-agent + global kill switch · S11-A registry + compatibility view.
--
-- Additive except one object: public.academy_agent_staff (6 rows, no code,
-- view, function or cron consumers — measured 2026-12-01 14:20 CT) is renamed
-- to academy_agent_staff_legacy_20261201 and replaced by an auto-updatable
-- compatibility VIEW over agent_registry, per S11-A. Rollback = drop the view,
-- rename the legacy table back.
--
-- Security model: RLS on every table with NO policies; anon/authenticated
-- revoked. Only service_role (the worker) and postgres (pg_cron) touch any of
-- this, and writes go through the named SECURITY DEFINER RPCs below (S8-B).

begin;

-- ───────────────────────────── helpers ─────────────────────────────

create or replace function public.agent_touch_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;

-- Leak scan (Trust measure: zero raw secrets in any prompt, log or memory row).
-- Patterns: Anthropic keys, Supabase secret keys, JWTs (service-role tokens),
-- AWS access keys, GitHub/Linear/Notion/Slack/Resend/Stripe tokens, PEM keys.
create or replace function public.agent_contains_secret(p text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p, '') ~ (
    'sk-ant-[A-Za-z0-9_-]{10,}'
    || '|sb_secret_[A-Za-z0-9_-]{10,}'
    || '|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'
    || '|AKIA[0-9A-Z]{16}'
    || '|gh[pousr]_[A-Za-z0-9]{30,}'
    || '|lin_(api|oauth)_[A-Za-z0-9]{20,}'
    || '|(secret|ntn)_[A-Za-z0-9]{40,}'
    || '|xox[abpors]-[A-Za-z0-9-]{10,}'
    || '|re_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}'
    || '|[rs]k_live_[A-Za-z0-9]{16,}'
    || '|-----BEGIN [A-Z ]*PRIVATE KEY-----'
  )
$$;

create or replace function public.agent_reject_secrets() returns trigger
language plpgsql set search_path = public as $$
declare v text := to_jsonb(new)::text;
begin
  if public.agent_contains_secret(v) then
    raise exception 'agent leak scan: % row contains what looks like a raw secret; store a credential-proxy ref instead', tg_table_name
      using errcode = 'P0001';
  end if;
  return new;
end $$;

-- ───────────────────────────── registry + kill switch ─────────────────────────────

create table public.agent_platform_flags (
  id             boolean primary key default true check (id),
  agents_enabled boolean not null default true,       -- GLOBAL kill switch (S10-B)
  reason         text,
  platform_version text not null default 'v1.0',
  updated_at     timestamptz not null default now()
);
insert into public.agent_platform_flags (id) values (true);
create trigger trg_agent_platform_flags_touch before update on public.agent_platform_flags
  for each row execute function public.agent_touch_updated_at();

create table public.agent_registry (
  agent_key         text primary key check (agent_key ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  aoa_id            text unique,                         -- 'AOA-01' …
  linear_issue      text,                                -- 'FDY-377' …
  agent_name        text not null,
  call_sign         text not null,
  function          text not null,
  product           text,
  seat              text,
  owner_seat        text,
  tier              smallint check (tier between 1 and 3),
  autonomy_level    text not null default 'L0' check (autonomy_level in ('L0','L1','L2','L3','L4')),
  enabled           boolean not null default false,      -- per-agent kill switch (S10-B)
  paused_reason     text,                                -- 'budget_100' | 'manual' | 'trust_violation' …
  spec_version      text not null default 'v0.0',
  budget_usd_month  numeric(10,2) not null default 10 check (budget_usd_month >= 0),
  budget_warned_month date,                              -- month the 80% warning was raised
  outcome_unit      text,                                -- cost-per-outcome denominator
  -- carried from academy_agent_staff (compatibility view columns)
  academy_staff_id  uuid unique,
  activation_status public.academy_activation_status,
  activation_trigger text,
  cadence           text,
  last_run_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.agent_registry is
  'FDY-376 AOA-00: one row per always-on agent. enabled + agent_platform_flags.agents_enabled are the kill switch, checked at the start of every run. academy_agent_staff is a compatibility view over the academy rows.';

-- A row inserted through the compatibility view carries only agent_name: derive the key.
create or replace function public.agent_registry_default_key() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.agent_key is null then
    new.agent_key := left(trim(both '-' from regexp_replace(lower(new.agent_name), '[^a-z0-9]+', '-', 'g')), 40);
  end if;
  return new;
end $$;
create trigger trg_agent_registry_default_key before insert on public.agent_registry
  for each row execute function public.agent_registry_default_key();
create trigger trg_agent_registry_touch before update on public.agent_registry
  for each row execute function public.agent_touch_updated_at();

-- Seed: the six academy_agent_staff rows (ids preserved), then the AOA roster.
insert into public.agent_registry
  (agent_key, agent_name, call_sign, function, academy_staff_id, activation_status,
   activation_trigger, cadence, last_run_at, created_at, product, seat)
select lower(s.agent_name), s.agent_name, s.call_sign, s.function, s.id, s.activation_status,
       s.activation_trigger, s.cadence, s.last_run_at, s.created_at, 'Academy', s.function
from public.academy_agent_staff s;

-- Tiers / budgets per FDY-375 roster + P12-A (T1 $50, T2 $25, T3 $10, platform $10).
insert into public.agent_registry
  (agent_key, aoa_id, linear_issue, agent_name, call_sign, function, product, seat, owner_seat, tier, budget_usd_month, outcome_unit)
values
  ('platform',           'AOA-00','FDY-376','Agent Platform','Platform','Platform jobs: scheduler, reconciliation, downshift tests','Estate','Senior Faraday Architect','Senior Faraday Architect',null,10,null),
  ('signal-pipeline',    'AOA-01','FDY-377','Signal Pipeline Agent','Signal','Signal & Data Pipeline Engineer','Predicts / estate','Signal & Data Pipeline Engineer','Senior Faraday Architect',1,50,'source repaired'),
  ('jw-monitor',         'AOA-02','FDY-378','Jurisdiction Watch Monitor','JW Monitor','Event-driven county brief freshness','Jurisdiction Watch','Jurisdiction Watch Monitor','Senior Faraday Architect',1,50,'county brief refreshed'),
  ('briefing-desk',      'AOA-03','FDY-379','Briefing Desk','Desk','Keeps the Briefing Library current','Briefing Library','Briefing Desk','Senior Faraday Architect',1,50,'brief kept fresh'),
  ('fact-check-monitor', 'AOA-04','FDY-380','Fact-Check Monitor','Constance','ThoughtForge Fact-Checker (Constance Wright)','ThoughtForge','Constance Wright, Fact-Checker','Senior Faraday Architect',2,25,null),
  ('chief-forecaster',   'AOA-05','FDY-381','Chief Forecaster + Red Team','Forecaster','Grading, calibration and pre-publication challenge','Faraday Predicts','Chief Forecaster','Senior Faraday Architect',1,50,'forecast graded'),
  ('pqm',                'AOA-06','FDY-382','Program & Quality Manager','PQM','Event-driven release gates and stop-the-line','Estate','Program & Quality Manager','Senior Faraday Architect',1,50,null),
  ('skill-scout-fit',    'AOA-12','FDY-388','Skill Scout agent-fit mode','Scout','Tags Skill Radar candidates to each always-on agent','Estate','Top Skill Scout','Senior Faraday Architect',null,10,null);

update public.agent_registry set aoa_id='AOA-07', linear_issue='FDY-383', tier=2, budget_usd_month=25 where agent_key='sibyl';
update public.agent_registry set aoa_id='AOA-08', linear_issue='FDY-384', tier=3, budget_usd_month=10 where agent_key='hermes';
update public.agent_registry set aoa_id='AOA-09', linear_issue='FDY-385', tier=2, budget_usd_month=25 where agent_key='ariadne';
update public.agent_registry set aoa_id='AOA-10', linear_issue='FDY-386', tier=2, budget_usd_month=25 where agent_key='argus';
update public.agent_registry set aoa_id='AOA-11', linear_issue='FDY-387', tier=3, budget_usd_month=10 where agent_key='gutenberg';
-- Scheherazade stays on-demand by design (FDY-375 "Not candidates"): registered, $0, never enabled.
update public.agent_registry set budget_usd_month=0, paused_reason='on-demand by design (FDY-375)' where agent_key='scheherazade';

-- Compatibility view (S11-A). Simple single-table view → auto-updatable, so
-- existing reads/updates of academy_agent_staff keep working.
alter table public.academy_agent_staff rename to academy_agent_staff_legacy_20261201;
revoke all on public.academy_agent_staff_legacy_20261201 from anon, authenticated;
comment on table public.academy_agent_staff_legacy_20261201 is
  'FDY-376: pre-registry snapshot of academy_agent_staff, frozen 2026-12-01. Live data is agent_registry via the academy_agent_staff view.';

create view public.academy_agent_staff with (security_invoker = true) as
  select academy_staff_id as id, agent_name, call_sign, function, activation_status,
         activation_trigger, cadence, last_run_at, created_at, updated_at
  from public.agent_registry
  where academy_staff_id is not null;
alter view public.academy_agent_staff alter column id set default gen_random_uuid();
alter view public.academy_agent_staff alter column created_at set default now();
alter view public.academy_agent_staff alter column updated_at set default now();

-- ───────────────────────────── run ledger ─────────────────────────────

create table public.agent_runs (
  id              uuid primary key default gen_random_uuid(),
  agent_key       text not null references public.agent_registry(agent_key),
  trigger         text not null default 'inbox' check (trigger in ('inbox','manual','replay','eval')),
  mode            text not null check (mode in ('shadow','live')),
  autonomy_level  text not null,
  spec_version    text,
  holder          text not null,                         -- worker identity (lease holder)
  status          text not null default 'running'
                  check (status in ('running','succeeded','failed','lost','refused')),
  outcome         text check (outcome in ('message','silent','ask_myke')),
  event_ids       bigint[] not null default '{}',
  events_count    int not null default 0,
  actions         jsonb not null default '[]',
  outcome_units   numeric(10,2) not null default 0,
  calls_count     int not null default 0,
  input_tokens          bigint not null default 0,
  cache_write_5m_tokens bigint not null default 0,
  cache_write_1h_tokens bigint not null default 0,
  cache_read_tokens     bigint not null default 0,
  output_tokens         bigint not null default 0,
  cost_usd        numeric(12,6) not null default 0,
  unpriced_calls  int not null default 0,
  error           text,
  started_at      timestamptz not null default now(),
  heartbeat_at    timestamptz not null default now(),
  ended_at        timestamptz,
  check ((status = 'succeeded') = (outcome is not null))
);
create index agent_runs_agent_started on public.agent_runs (agent_key, started_at desc);
create index agent_runs_running on public.agent_runs (agent_key) where status = 'running';

-- One active worker per agent (P3-B: 15 minutes, extended by heartbeat).
create table public.agent_leases (
  agent_key    text primary key references public.agent_registry(agent_key),
  run_id       uuid not null references public.agent_runs(id),
  holder       text not null,
  acquired_at  timestamptz not null default now(),
  heartbeat_at timestamptz not null default now(),
  expires_at   timestamptz not null
);

-- ───────────────────────────── inbox ─────────────────────────────

create table public.agent_inbox (
  id             bigint generated always as identity primary key,
  agent_key      text not null references public.agent_registry(agent_key),
  event_type     text not null check (event_type ~ '^[a-z0-9_.:-]{1,64}$'),
  normalized_key text not null check (length(normalized_key) between 1 and 500),
  dedupe_key     text generated always as (agent_key || '|' || event_type || '|' || normalized_key) stored,
  payload        jsonb not null default '{}',
  source         text not null default 'unknown',       -- 'timer' | 'webhook' | 'agent:<key>' | 'question' …
  status         text not null default 'pending'
                 check (status in ('pending','claimed','done','dead')),
  available_at   timestamptz not null default now(),
  scheduled_for  timestamptz,                           -- timer due time → scheduler lag
  duplicate_count int not null default 0,               -- repeat enqueues merged into this row
  attempts       int not null default 0,
  run_id         uuid references public.agent_runs(id),
  last_error     text,
  created_at     timestamptz not null default now(),
  claimed_at     timestamptz,
  processed_at   timestamptz
);
-- P2-B: at most one PENDING event per (agent, event_type, normalized_key). A repeat
-- while it is still pending is merged (payload latest-wins, duplicate_count++).
-- A repeat while it is CLAIMED (a run is working on it) or after it was processed
-- is a new event: merging into a claimed row would lose an update that arrived
-- mid-run, and "zero lost events" is the platform's outcome measure.
create unique index agent_inbox_pending_dedupe on public.agent_inbox (dedupe_key)
  where status = 'pending';
create index agent_inbox_pending on public.agent_inbox (agent_key, available_at, id) where status = 'pending';
create index agent_inbox_run on public.agent_inbox (run_id);

-- ───────────────────────────── timers ─────────────────────────────

create table public.agent_timers (
  id             bigint generated always as identity primary key,
  agent_key      text not null references public.agent_registry(agent_key),
  kind           text not null check (kind in ('followup','schedule')),
  name           text not null check (name ~ '^[a-z0-9_.:-]{1,80}$'),
  event_type     text not null default 'timer',
  normalized_key text,                                  -- default: 'timer:<name>' (+ due epoch for schedules)
  payload        jsonb not null default '{}',
  next_due_at    timestamptz not null,
  every          interval check (every is null or every >= interval '1 minute'),
  status         text not null default 'active' check (status in ('active','fired','cancelled')),
  fire_count     int not null default 0,
  last_fired_at  timestamptz,
  created_by_run uuid references public.agent_runs(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check ((kind = 'schedule') = (every is not null))
);
create unique index agent_timers_active_name on public.agent_timers (agent_key, name) where status = 'active';
create index agent_timers_due on public.agent_timers (next_due_at) where status = 'active';
create trigger trg_agent_timers_touch before update on public.agent_timers
  for each row execute function public.agent_touch_updated_at();

-- ───────────────────────────── memory ─────────────────────────────

create table public.agent_memory (
  agent_key      text not null references public.agent_registry(agent_key),
  path           text not null check (path ~ '^[a-z0-9_][a-z0-9_./-]{0,150}\.md$' and path !~ '\.\.'),
  content        text not null default '',
  record_refs    jsonb not null default '[]',           -- pointers, e.g. [{"table":"source_registry","id":"…"}]
  version        int not null default 1,
  updated_by_run uuid references public.agent_runs(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (agent_key, path),
  check (length(content) <= 200000)
);
create table public.agent_memory_history (
  id         bigint generated always as identity primary key,
  agent_key  text not null,
  path       text not null,
  version    int not null,
  content    text not null,
  record_refs jsonb not null,
  updated_by_run uuid,
  archived_at timestamptz not null default now()
);
create index agent_memory_history_path on public.agent_memory_history (agent_key, path, version desc);

create or replace function public.agent_memory_archive() returns trigger
language plpgsql set search_path = public as $$
begin
  insert into public.agent_memory_history (agent_key, path, version, content, record_refs, updated_by_run)
  values (old.agent_key, old.path, old.version, old.content, old.record_refs, old.updated_by_run);
  return new;
end $$;
create trigger trg_agent_memory_archive before update or delete on public.agent_memory
  for each row execute function public.agent_memory_archive();

-- ───────────────────────────── questions (approvals) + outbox ─────────────────────────────

create table public.agent_questions (
  id             bigint generated always as identity primary key,
  agent_key      text not null references public.agent_registry(agent_key),
  run_id         uuid references public.agent_runs(id),
  kind           text not null default 'approval'
                 check (kind in ('approval','general','unpause','budget_warning','fable_use','reconciliation')),
  step           text,                                  -- fable_use: the routing step it unlocks
  question       text not null,
  context        jsonb not null default '{}',
  options        jsonb not null default '[]',
  reversible     boolean not null default false,
  default_answer text,                                  -- applies at deadline only when reversible (S6-B)
  deadline       timestamptz,
  status         text not null default 'open'
                 check (status in ('open','answered','defaulted','withdrawn')),
  approved       boolean,
  answer         text,
  answered_by    text,
  answered_at    timestamptz,
  consumed_by_run uuid references public.agent_runs(id), -- fable_use approvals are single-use
  notion_ref     text,
  linear_comment_ref text,
  created_at     timestamptz not null default now(),
  check (not (default_answer is not null and not reversible))
);
create index agent_questions_open on public.agent_questions (deadline) where status = 'open';
-- One open budget/unpause question per agent at a time.
create unique index agent_questions_one_open_budget on public.agent_questions (agent_key, kind)
  where status = 'open' and kind in ('unpause','budget_warning');

create table public.agent_outbox (
  id           bigint generated always as identity primary key,
  agent_key    text not null references public.agent_registry(agent_key),
  run_id       uuid references public.agent_runs(id),
  question_id  bigint references public.agent_questions(id),
  kind         text not null check (kind in ('status_line','digest','question')),
  channel      text not null check (channel in ('notion_status_log','notion_digest','notion_questions','linear_comment')),
  subject      text,
  body         text not null check (length(body) between 1 and 20000),
  status       text not null default 'pending'
               check (status in ('pending','sending','sent','failed','suppressed_shadow')),
  attempts     int not null default 0,
  last_error   text,
  external_ref text,
  created_at   timestamptz not null default now(),
  claimed_at   timestamptz,
  sent_at      timestamptz
);
create index agent_outbox_pending on public.agent_outbox (created_at) where status = 'pending';

-- ───────────────────────────── cost: prices, calls, routing ─────────────────────────────

create table public.agent_model_prices (
  id                  bigint generated always as identity primary key,
  model               text not null,
  prompt_tokens_min   bigint not null default 0,        -- tier lower bound (inclusive)
  prompt_tokens_max   bigint,                           -- tier upper bound (inclusive); null = unbounded
  input_per_mtok      numeric(10,4) not null,
  cache_write_5m_per_mtok numeric(10,4) not null,
  cache_write_1h_per_mtok numeric(10,4) not null,
  cache_read_per_mtok numeric(10,4) not null,
  output_per_mtok     numeric(10,4) not null,
  batch_multiplier    numeric(4,3) not null default 0.5, -- applied to input + output (FDY-376 §2)
  effective_from      timestamptz not null,
  source              text not null,
  created_at          timestamptz not null default now(),
  unique (model, prompt_tokens_min, effective_from)
);
insert into public.agent_model_prices
  (model, prompt_tokens_min, prompt_tokens_max, input_per_mtok, cache_write_5m_per_mtok, cache_write_1h_per_mtok, cache_read_per_mtok, output_per_mtok, effective_from, source)
values
  ('claude-opus-5-5',   0,      null,   4.00, 5.00,  8.00, 0.20, 20.00, '2026-11-14', 'platform.claude.com list price, recorded in FDY-376 2026-11-14'),
  ('claude-sonnet-5-5', 0,      null,   2.00, 2.50,  4.00, 0.10, 10.00, '2026-11-14', 'platform.claude.com list price, recorded in FDY-376 2026-11-14'),
  ('claude-haiku-5-5',  0,      100000, 0.10, 0.125, 0.20, 0.01,  0.50, '2026-11-14', 'platform.claude.com list price, recorded in FDY-376 2026-11-14'),
  ('claude-haiku-5-5',  100001, null,   0.50, 0.625, 1.00, 0.05,  2.50, '2026-11-14', 'platform.claude.com list price, recorded in FDY-376 2026-11-14'),
  ('claude-fable-5-2',  0,      null,   8.00, 10.00, 16.00, 0.40, 40.00, '2026-11-14', 'input/output from FDY-375 routing table; cache rates DERIVED by the Opus/Sonnet ratios (1.25x/2x/0.05x) — verify');

create table public.agent_model_routing (
  id               bigint generated always as identity primary key,
  agent_key        text not null references public.agent_registry(agent_key),
  step             text not null check (step ~ '^[a-z0-9_.:-]{1,64}$'),
  deterministic    boolean not null default false,     -- step handled by code, not a model
  model            text,
  effort           text check (effort in ('low','medium','high','xhigh')),
  batch            boolean not null default false,
  cache_duration   text not null default '5m' check (cache_duration in ('none','5m','1h')),
  escalation_rule  jsonb not null default '{"on":["low_confidence","check_failed","coworker_dispute"]}',
  next_rung_model  text,
  next_rung_effort text check (next_rung_effort in ('low','medium','high','xhigh')),
  max_escalations  smallint not null default 2 check (max_escalations between 0 and 2),
  effective_from   timestamptz not null default now(),
  change_reason    text not null check (length(trim(change_reason)) >= 5),
  changed_by       text not null default current_user,
  created_at       timestamptz not null default now(),
  check (deterministic or model is not null),
  unique (agent_key, step, effective_from)
);
-- Routing is append-only: a change is a new row with a reason (P13-B).
create or replace function public.agent_routing_append_only() returns trigger
language plpgsql set search_path = public as $$
begin raise exception 'agent_model_routing is append-only: insert a new row with effective_from and change_reason'; end $$;
create trigger trg_agent_routing_append_only before update or delete on public.agent_model_routing
  for each row execute function public.agent_routing_append_only();

create view public.v_agent_model_routing_current with (security_invoker = true) as
  select distinct on (agent_key, step) *
  from public.agent_model_routing
  where effective_from <= now()
  order by agent_key, step, effective_from desc;

create table public.agent_calls (
  id                    bigint generated always as identity primary key,
  run_id                uuid not null references public.agent_runs(id),
  agent_key             text not null references public.agent_registry(agent_key),
  step                  text not null,
  model                 text not null,
  effort                text,
  batch                 boolean not null default false,
  cache_duration        text,
  deterministic         boolean not null default false,
  escalated_from_model  text,
  escalated_from_effort text,
  escalation_reason     text,
  input_tokens          bigint not null default 0 check (input_tokens >= 0),
  cache_write_5m_tokens bigint not null default 0 check (cache_write_5m_tokens >= 0),
  cache_write_1h_tokens bigint not null default 0 check (cache_write_1h_tokens >= 0),
  cache_read_tokens     bigint not null default 0 check (cache_read_tokens >= 0),
  output_tokens         bigint not null default 0 check (output_tokens >= 0),
  prompt_tokens         bigint generated always as (input_tokens + cache_write_5m_tokens + cache_write_1h_tokens + cache_read_tokens) stored,
  price_id              bigint references public.agent_model_prices(id),
  cost_usd              numeric(12,6),                 -- null = no price row matched (flagged, never dropped)
  request_id            text,
  api_key_ref           text,                          -- credential-proxy key label (P10-B), never the key
  created_at            timestamptz not null default now()
);
create index agent_calls_run on public.agent_calls (run_id);
create index agent_calls_agent_month on public.agent_calls (agent_key, created_at);

create table public.agent_routing_tests (
  id           bigint generated always as identity primary key,
  agent_key    text not null references public.agent_registry(agent_key),
  step         text not null,
  from_model   text, from_effort text,
  to_model     text, to_effort text,
  eval_set     text not null,
  cases        int not null check (cases > 0),
  score_from   numeric(6,2),
  score_to     numeric(6,2),
  delta        numeric(6,2) generated always as (score_to - score_from) stored,
  verdict      text check (verdict in ('downshift','hold','upshift')),
  notes        text,
  run_at       timestamptz not null default now()
);

create table public.agent_cost_reconciliation (
  month          date primary key check (month = date_trunc('month', month)::date),
  logged_usd     numeric(12,4) not null,
  anthropic_usd  numeric(12,4) not null,
  variance_pct   numeric(8,3) generated always as
                   (case when anthropic_usd = 0 then null else round(100 * abs(logged_usd - anthropic_usd) / anthropic_usd, 3) end) stored,
  question_id    bigint references public.agent_questions(id),
  source         text not null default 'anthropic usage_cost api',
  notes          text,
  run_at         timestamptz not null default now()
);

-- leak-scan guards on every free-text surface an agent writes
create trigger trg_agent_memory_leak   before insert or update on public.agent_memory    for each row execute function public.agent_reject_secrets();
create trigger trg_agent_outbox_leak   before insert or update on public.agent_outbox    for each row execute function public.agent_reject_secrets();
create trigger trg_agent_questions_leak before insert or update on public.agent_questions for each row execute function public.agent_reject_secrets();
create trigger trg_agent_inbox_leak    before insert or update on public.agent_inbox     for each row execute function public.agent_reject_secrets();
create trigger trg_agent_runs_leak     before insert or update of actions, error on public.agent_runs for each row execute function public.agent_reject_secrets();

-- ───────────────────────────── cost functions ─────────────────────────────

create or replace function public.agent_price_for(p_model text, p_prompt_tokens bigint, p_at timestamptz default now())
returns public.agent_model_prices language sql stable set search_path = public as $$
  select * from public.agent_model_prices
  where model = p_model and effective_from <= p_at
    and p_prompt_tokens >= prompt_tokens_min
    and (prompt_tokens_max is null or p_prompt_tokens <= prompt_tokens_max)
  order by effective_from desc limit 1
$$;

-- FDY-376 §3: each of the five counts times its rate, summed; batch halves input + output.
create or replace function public.agent_compute_cost(
  p_price public.agent_model_prices, p_input bigint, p_cw5 bigint, p_cw1h bigint, p_cr bigint, p_output bigint, p_batch boolean)
returns numeric language sql immutable as $$
  select case when p_price.id is null then null else round((
      p_input  * p_price.input_per_mtok  * case when p_batch then p_price.batch_multiplier else 1 end
    + p_cw5    * p_price.cache_write_5m_per_mtok
    + p_cw1h   * p_price.cache_write_1h_per_mtok
    + p_cr     * p_price.cache_read_per_mtok
    + p_output * p_price.output_per_mtok * case when p_batch then p_price.batch_multiplier else 1 end
  ) / 1000000.0, 6) end
$$;

create or replace function public.agent_month_spend(p_agent text, p_month date default date_trunc('month', now())::date)
returns numeric language sql stable set search_path = public as $$
  select coalesce(sum(cost_usd), 0) from public.agent_calls
  where agent_key = p_agent
    and created_at >= p_month and created_at < (p_month + interval '1 month')
$$;

-- ───────────────────────────── RPCs ─────────────────────────────

-- Enqueue an event (webhooks, crons, other agents, the scheduler). Dedupe-merges.
create or replace function public.agent_enqueue(
  p_agent text, p_event_type text, p_normalized_key text,
  p_payload jsonb default '{}', p_source text default 'unknown',
  p_available_at timestamptz default now(), p_scheduled_for timestamptz default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  insert into public.agent_inbox (agent_key, event_type, normalized_key, payload, source, available_at, scheduled_for)
  values (p_agent, p_event_type, p_normalized_key, coalesce(p_payload, '{}'), p_source, p_available_at, p_scheduled_for)
  on conflict (dedupe_key) where status = 'pending'
  do update set duplicate_count = agent_inbox.duplicate_count + 1,
                payload = excluded.payload,
                available_at = least(agent_inbox.available_at, excluded.available_at)
  returning id into v_id;
  return v_id;
end $$;

-- Return a lost run's claimed events to the queue (used by the reaper and by takeover).
-- p_backoff=false for a lost lease: the worker died, not the event, so it is
-- re-offered at once (attempts still counts, so a poison event still dies at 5).
create or replace function public.agent_release_run_events(p_run uuid, p_error text, p_backoff boolean default true)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.agent_inbox
     set status = case when attempts + 1 >= 5 then 'dead' else 'pending' end,
         attempts = attempts + 1,
         available_at = case when p_backoff then now() + make_interval(mins => least(60, (2 ^ attempts)::int)) else now() end,
         last_error = left(p_error, 1000),
         processed_at = case when attempts + 1 >= 5 then now() end,
         run_id = case when attempts + 1 >= 5 then run_id end,
         claimed_at = null
   where run_id = p_run and status = 'claimed';
  get diagnostics n = row_count;
  return n;
end $$;

-- Start a run: kill switch → budget → events present → lease → claim batch.
create or replace function public.agent_begin_run(
  p_agent text, p_holder text, p_max_events int default 25, p_trigger text default 'inbox')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.agent_registry;
  f public.agent_platform_flags;
  v_run uuid;
  v_old public.agent_leases;
  v_events jsonb;
  v_ids bigint[];
  v_spend numeric;
begin
  select * into f from public.agent_platform_flags;
  select * into r from public.agent_registry where agent_key = p_agent;
  if r.agent_key is null then return jsonb_build_object('ok', false, 'reason', 'unknown_agent'); end if;
  if not f.agents_enabled then return jsonb_build_object('ok', false, 'reason', 'global_kill_switch'); end if;
  if not r.enabled then return jsonb_build_object('ok', false, 'reason', 'agent_disabled', 'paused_reason', r.paused_reason); end if;

  v_spend := public.agent_month_spend(p_agent);
  if v_spend >= r.budget_usd_month then
    perform public.agent_pause_for_budget(p_agent, v_spend);
    return jsonb_build_object('ok', false, 'reason', 'budget_exhausted', 'spend_usd', v_spend);
  end if;

  -- Lease: refuse if held; if expired, mark the old run lost and re-offer its
  -- events BEFORE looking for work, so a dead worker's batch is picked up now.
  select * into v_old from public.agent_leases where agent_key = p_agent for update;
  if v_old.agent_key is not null and v_old.expires_at > now() then
    return jsonb_build_object('ok', false, 'reason', 'lease_held', 'holder', v_old.holder, 'expires_at', v_old.expires_at);
  end if;
  if v_old.agent_key is not null then
    update public.agent_runs set status = 'lost', ended_at = now(), error = 'lease expired (taken over)'
     where id = v_old.run_id and status = 'running';
    perform public.agent_release_run_events(v_old.run_id, 'lease expired', false);
    delete from public.agent_leases where agent_key = p_agent;
  end if;

  if p_trigger = 'inbox' and not exists (
       select 1 from public.agent_inbox where agent_key = p_agent and status = 'pending' and available_at <= now()) then
    return jsonb_build_object('ok', false, 'reason', 'no_events');
  end if;

  insert into public.agent_runs (agent_key, trigger, mode, autonomy_level, spec_version, holder)
  values (p_agent, p_trigger, case when r.autonomy_level = 'L0' then 'shadow' else 'live' end,
          r.autonomy_level, r.spec_version, p_holder)
  returning id into v_run;

  insert into public.agent_leases (agent_key, run_id, holder, expires_at)
  values (p_agent, v_run, p_holder, now() + interval '15 minutes');

  with picked as (
    select id from public.agent_inbox
     where agent_key = p_agent and status = 'pending' and available_at <= now()
     order by id limit greatest(1, least(p_max_events, 200))
     for update skip locked
  ), claimed as (
    update public.agent_inbox i set status = 'claimed', run_id = v_run, claimed_at = now()
      from picked where i.id = picked.id
    returning i.id, i.event_type, i.normalized_key, i.payload, i.source, i.attempts, i.duplicate_count, i.created_at
  )
  select coalesce(jsonb_agg(to_jsonb(claimed) order by claimed.id), '[]'), coalesce(array_agg(claimed.id order by claimed.id), '{}')
    into v_events, v_ids from claimed;

  update public.agent_runs set event_ids = v_ids, events_count = coalesce(array_length(v_ids, 1), 0) where id = v_run;
  update public.agent_registry set last_run_at = now() where agent_key = p_agent;

  return jsonb_build_object('ok', true, 'run_id', v_run, 'mode', case when r.autonomy_level = 'L0' then 'shadow' else 'live' end,
    'autonomy_level', r.autonomy_level, 'spec_version', r.spec_version,
    'budget_usd_month', r.budget_usd_month, 'spend_usd', v_spend, 'events', v_events,
    'lease_expires_at', now() + interval '15 minutes');
end $$;

create or replace function public.agent_heartbeat(p_run uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_exp timestamptz; v_agent text; v_enabled boolean; v_global boolean;
begin
  update public.agent_leases set heartbeat_at = now(), expires_at = now() + interval '15 minutes'
   where run_id = p_run returning expires_at, agent_key into v_exp, v_agent;
  if v_exp is null then return jsonb_build_object('ok', false, 'reason', 'lease_lost'); end if;
  update public.agent_runs set heartbeat_at = now() where id = p_run;
  select r.enabled, f.agents_enabled into v_enabled, v_global from public.agent_registry r, public.agent_platform_flags f where r.agent_key = v_agent;
  -- The kill switch is honoured mid-run too: the worker stops at its next heartbeat.
  return jsonb_build_object('ok', v_enabled and v_global, 'reason', case when not v_global then 'global_kill_switch' when not v_enabled then 'agent_disabled' end, 'expires_at', v_exp);
end $$;

-- Pause an agent that hit 100% of its monthly budget and ask Myke to resume (P11-B).
create or replace function public.agent_pause_for_budget(p_agent text, p_spend numeric)
returns void language plpgsql security definer set search_path = public as $$
declare r public.agent_registry;
begin
  update public.agent_registry set enabled = false, paused_reason = 'budget_100'
   where agent_key = p_agent and (enabled or paused_reason is distinct from 'budget_100')
  returning * into r;
  if r.agent_key is null then select * into r from public.agent_registry where agent_key = p_agent; end if;
  insert into public.agent_questions (agent_key, kind, question, context, reversible)
  values (p_agent, 'unpause',
          format('%s hit its monthly budget ($%s of $%s). Resume it for the rest of the month (and raise the budget)?',
                 r.agent_name, round(p_spend, 2), r.budget_usd_month),
          jsonb_build_object('spend_usd', p_spend, 'budget_usd_month', r.budget_usd_month, 'month', date_trunc('month', now())::date),
          false)
  on conflict (agent_key, kind) where status = 'open' and kind in ('unpause','budget_warning') do nothing;
end $$;

-- Gate a model before the worker calls it. Fable needs an approved, unused fable_use question.
create or replace function public.agent_authorize_model(p_run uuid, p_step text, p_model text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_agent text; v_q bigint;
begin
  select agent_key into v_agent from public.agent_runs where id = p_run and status = 'running';
  if v_agent is null then return jsonb_build_object('ok', false, 'reason', 'run_not_running'); end if;
  if p_model like 'claude-fable%' then
    select id into v_q from public.agent_questions
     where agent_key = v_agent and kind = 'fable_use' and status = 'answered' and approved
       and consumed_by_run is null and (step is null or step = p_step)
     order by answered_at limit 1 for update skip locked;
    if v_q is null then
      return jsonb_build_object('ok', false, 'reason', 'fable_requires_approval');
    end if;
    update public.agent_questions set consumed_by_run = p_run where id = v_q;
    return jsonb_build_object('ok', true, 'approval_question_id', v_q);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Log one API call (FDY-376 §1): cost at write time from the price row in effect (P9-B),
-- roll up into the run, enforce the escalation cap and the budget (warn 80, pause 100).
create or replace function public.agent_record_call(
  p_run uuid, p_step text, p_model text,
  p_input bigint default 0, p_cw5 bigint default 0, p_cw1h bigint default 0, p_cr bigint default 0, p_output bigint default 0,
  p_batch boolean default false, p_effort text default null, p_cache_duration text default null,
  p_escalated_from_model text default null, p_escalated_from_effort text default null, p_escalation_reason text default null,
  p_deterministic boolean default false, p_request_id text default null, p_api_key_ref text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_run public.agent_runs;
  r public.agent_registry;
  v_price public.agent_model_prices;
  v_cost numeric;
  v_esc int;
  v_max int;
  v_spend numeric;
  v_call bigint;
  v_budget_state text := 'ok';
begin
  select * into v_run from public.agent_runs where id = p_run;
  if v_run.id is null then raise exception 'agent_record_call: unknown run %', p_run; end if;

  if p_escalated_from_model is not null or p_escalated_from_effort is not null then
    select count(*) into v_esc from public.agent_calls
     where run_id = p_run and step = p_step and (escalated_from_model is not null or escalated_from_effort is not null);
    select coalesce(max_escalations, 2) into v_max from public.v_agent_model_routing_current
     where agent_key = v_run.agent_key and step = p_step;
    if v_esc >= coalesce(v_max, 2) then
      raise exception 'agent_record_call: step % already escalated % time(s) this run (max %)', p_step, v_esc, coalesce(v_max, 2);
    end if;
  end if;

  if not p_deterministic then
    v_price := public.agent_price_for(p_model, coalesce(p_input,0) + coalesce(p_cw5,0) + coalesce(p_cw1h,0) + coalesce(p_cr,0));
    v_cost := public.agent_compute_cost(v_price, coalesce(p_input,0), coalesce(p_cw5,0), coalesce(p_cw1h,0), coalesce(p_cr,0), coalesce(p_output,0), p_batch);
  else
    v_cost := 0;
  end if;

  insert into public.agent_calls (run_id, agent_key, step, model, effort, batch, cache_duration, deterministic,
    escalated_from_model, escalated_from_effort, escalation_reason,
    input_tokens, cache_write_5m_tokens, cache_write_1h_tokens, cache_read_tokens, output_tokens,
    price_id, cost_usd, request_id, api_key_ref)
  values (p_run, v_run.agent_key, p_step, p_model, p_effort, p_batch, p_cache_duration, p_deterministic,
    p_escalated_from_model, p_escalated_from_effort, p_escalation_reason,
    coalesce(p_input,0), coalesce(p_cw5,0), coalesce(p_cw1h,0), coalesce(p_cr,0), coalesce(p_output,0),
    v_price.id, v_cost, p_request_id, p_api_key_ref)
  returning id into v_call;

  update public.agent_runs set
    calls_count = calls_count + 1,
    input_tokens = input_tokens + coalesce(p_input,0),
    cache_write_5m_tokens = cache_write_5m_tokens + coalesce(p_cw5,0),
    cache_write_1h_tokens = cache_write_1h_tokens + coalesce(p_cw1h,0),
    cache_read_tokens = cache_read_tokens + coalesce(p_cr,0),
    output_tokens = output_tokens + coalesce(p_output,0),
    cost_usd = cost_usd + coalesce(v_cost, 0),
    unpriced_calls = unpriced_calls + case when v_cost is null then 1 else 0 end
  where id = p_run;

  select * into r from public.agent_registry where agent_key = v_run.agent_key;
  v_spend := public.agent_month_spend(r.agent_key);
  if r.budget_usd_month > 0 and v_spend >= r.budget_usd_month then
    perform public.agent_pause_for_budget(r.agent_key, v_spend);
    v_budget_state := 'paused';
  elsif r.budget_usd_month > 0 and v_spend >= 0.8 * r.budget_usd_month
        and r.budget_warned_month is distinct from date_trunc('month', now())::date then
    update public.agent_registry set budget_warned_month = date_trunc('month', now())::date where agent_key = r.agent_key;
    insert into public.agent_questions (agent_key, run_id, kind, question, context, reversible, default_answer, deadline)
    values (r.agent_key, p_run, 'budget_warning',
      format('%s has used 80%% of its monthly budget ($%s of $%s). No action needed unless you want to raise it; it pauses at 100%%.',
             r.agent_name, round(v_spend, 2), r.budget_usd_month),
      jsonb_build_object('spend_usd', v_spend, 'budget_usd_month', r.budget_usd_month), true, 'acknowledged', now() + interval '3 days')
    on conflict (agent_key, kind) where status = 'open' and kind in ('unpause','budget_warning') do nothing;
    v_budget_state := 'warned';
  end if;

  return jsonb_build_object('call_id', v_call, 'cost_usd', v_cost, 'priced', v_cost is not null,
                            'month_spend_usd', v_spend, 'budget_state', v_budget_state);
end $$;

-- End a run in exactly one of three ways (FDY-376): message · silent · ask_myke.
-- Failed events (all on status=failed, or the listed ones) go back to the queue
-- with backoff; after 5 attempts they are dead (visible, never silently dropped).
create or replace function public.agent_end_run(
  p_run uuid, p_status text, p_outcome text default null,
  p_message text default null, p_message_subject text default null,
  p_question jsonb default null,                 -- {question, kind?, reversible?, default_answer?, deadline?, options?, context?, step?}
  p_actions jsonb default '[]', p_outcome_units numeric default 0,
  p_failed_event_ids bigint[] default '{}', p_error text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_run public.agent_runs;
  r public.agent_registry;
  v_q bigint;
  v_out bigint;
  v_shadow boolean;
  v_failed int := 0;
begin
  if p_status not in ('succeeded','failed') then raise exception 'agent_end_run: status must be succeeded or failed'; end if;
  if p_status = 'succeeded' and (p_outcome is null or p_outcome not in ('message','silent','ask_myke')) then
    raise exception 'agent_end_run: a succeeded run ends with message, silent or ask_myke';
  end if;
  if p_outcome = 'message' and coalesce(trim(p_message), '') = '' then raise exception 'agent_end_run: outcome message needs p_message'; end if;
  if p_outcome = 'ask_myke' and coalesce(trim(p_question->>'question'), '') = '' then raise exception 'agent_end_run: outcome ask_myke needs p_question.question'; end if;

  select * into v_run from public.agent_runs where id = p_run for update;
  if v_run.id is null then raise exception 'agent_end_run: unknown run %', p_run; end if;
  if v_run.status <> 'running' then
    return jsonb_build_object('ok', false, 'reason', 'run_not_running', 'status', v_run.status);
  end if;
  select * into r from public.agent_registry where agent_key = v_run.agent_key;
  v_shadow := v_run.mode = 'shadow';

  if p_status = 'failed' then
    v_failed := public.agent_release_run_events(p_run, coalesce(p_error, 'run failed'));
  else
    if coalesce(array_length(p_failed_event_ids, 1), 0) > 0 then
      update public.agent_inbox set status = case when attempts + 1 >= 5 then 'dead' else 'pending' end,
             attempts = attempts + 1, available_at = now() + make_interval(mins => least(60, (2 ^ attempts)::int)),
             last_error = left(coalesce(p_error, 'event failed'), 1000),
             run_id = case when attempts + 1 >= 5 then run_id end, claimed_at = null,
             processed_at = case when attempts + 1 >= 5 then now() end
       where run_id = p_run and status = 'claimed' and id = any(p_failed_event_ids);
      get diagnostics v_failed = row_count;
    end if;
    update public.agent_inbox set status = 'done', processed_at = now()
     where run_id = p_run and status = 'claimed';
  end if;

  if p_outcome = 'ask_myke' then
    insert into public.agent_questions (agent_key, run_id, kind, step, question, context, options, reversible, default_answer, deadline)
    values (v_run.agent_key, p_run, coalesce(p_question->>'kind', 'approval'), p_question->>'step', p_question->>'question',
            coalesce(p_question->'context', '{}'), coalesce(p_question->'options', '[]'),
            coalesce((p_question->>'reversible')::boolean, false), p_question->>'default_answer',
            coalesce((p_question->>'deadline')::timestamptz, now() + interval '2 days'))
    returning id into v_q;
    insert into public.agent_outbox (agent_key, run_id, question_id, kind, channel, subject, body, status)
    values (v_run.agent_key, p_run, v_q, 'question', 'notion_questions', r.agent_name || ' asks', p_question->>'question',
            case when v_shadow then 'suppressed_shadow' else 'pending' end);
  elsif p_outcome = 'message' then
    insert into public.agent_outbox (agent_key, run_id, kind, channel, subject, body, status)
    values (v_run.agent_key, p_run, 'status_line', 'notion_status_log', p_message_subject, p_message,
            case when v_shadow then 'suppressed_shadow' else 'pending' end)
    returning id into v_out;
  end if;

  update public.agent_runs set status = p_status, outcome = case when p_status = 'succeeded' then p_outcome end,
         actions = coalesce(p_actions, '[]'), outcome_units = coalesce(p_outcome_units, 0),
         error = left(p_error, 4000), ended_at = now()
   where id = p_run;
  delete from public.agent_leases where run_id = p_run;

  return jsonb_build_object('ok', true, 'question_id', v_q, 'outbox_id', v_out, 'events_requeued', v_failed, 'shadow', v_shadow);
end $$;

-- Timers an agent sets for itself (follow-ups) or recurring schedules.
create or replace function public.agent_set_timer(
  p_agent text, p_kind text, p_name text, p_due_at timestamptz, p_every interval default null,
  p_event_type text default 'timer', p_payload jsonb default '{}', p_normalized_key text default null, p_run uuid default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  update public.agent_timers set status = 'cancelled' where agent_key = p_agent and name = p_name and status = 'active';
  insert into public.agent_timers (agent_key, kind, name, next_due_at, every, event_type, payload, normalized_key, created_by_run)
  values (p_agent, p_kind, p_name, p_due_at, p_every, p_event_type, coalesce(p_payload,'{}'), p_normalized_key, p_run)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.agent_cancel_timer(p_agent text, p_name text)
returns boolean language sql security definer set search_path = public as $$
  with u as (update public.agent_timers set status = 'cancelled' where agent_key = p_agent and name = p_name and status = 'active' returning 1)
  select exists (select 1 from u)
$$;

-- Memory write with optional optimistic concurrency (p_expected_version).
create or replace function public.agent_memory_write(
  p_agent text, p_path text, p_content text, p_record_refs jsonb default '[]',
  p_expected_version int default null, p_run uuid default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_version int;
begin
  insert into public.agent_memory as m (agent_key, path, content, record_refs, updated_by_run)
  values (p_agent, p_path, p_content, coalesce(p_record_refs, '[]'), p_run)
  on conflict (agent_key, path) do update
     set content = excluded.content, record_refs = excluded.record_refs,
         version = m.version + 1, updated_by_run = excluded.updated_by_run, updated_at = now()
   where p_expected_version is null or m.version = p_expected_version
  returning version into v_version;
  if v_version is null then
    raise exception 'agent_memory_write: version conflict on %/% (expected %)', p_agent, p_path, p_expected_version
      using errcode = '40001';
  end if;
  return v_version;
end $$;

-- Myke answers a question (from the Notion block / Linear mirror). The answer
-- arrives back at the agent as a new inbox event (S6-B).
create or replace function public.agent_answer_question(
  p_question bigint, p_approved boolean, p_answer text default null, p_answered_by text default 'myke')
returns jsonb language plpgsql security definer set search_path = public as $$
declare q public.agent_questions;
begin
  update public.agent_questions set status = 'answered', approved = p_approved, answer = p_answer,
         answered_by = p_answered_by, answered_at = now()
   where id = p_question and status = 'open' returning * into q;
  if q.id is null then return jsonb_build_object('ok', false, 'reason', 'not_open'); end if;

  if q.kind = 'unpause' and p_approved then
    update public.agent_registry set enabled = true, paused_reason = null
     where agent_key = q.agent_key and paused_reason = 'budget_100';
  end if;
  if q.kind in ('approval','general','fable_use') then
    perform public.agent_enqueue(q.agent_key, 'question_answered', 'question:' || q.id,
      jsonb_build_object('question_id', q.id, 'kind', q.kind, 'approved', p_approved, 'answer', p_answer, 'run_id', q.run_id),
      'question');
  end if;
  return jsonb_build_object('ok', true, 'question_id', q.id, 'kind', q.kind);
end $$;

-- Outbox dispatcher contract: claim → deliver → mark. Shadow rows never leave.
create or replace function public.agent_outbox_claim(p_limit int default 20)
returns setof public.agent_outbox language sql security definer set search_path = public as $$
  update public.agent_outbox o set status = 'sending', claimed_at = now(), attempts = attempts + 1
   where o.id in (select id from public.agent_outbox
                   where status = 'pending' or (status = 'sending' and claimed_at < now() - interval '10 minutes')
                   order by created_at limit p_limit for update skip locked)
  returning o.*
$$;

create or replace function public.agent_outbox_mark(p_id bigint, p_ok boolean, p_external_ref text default null, p_error text default null)
returns void language sql security definer set search_path = public as $$
  update public.agent_outbox set
    status = case when p_ok then 'sent' when attempts >= 5 then 'failed' else 'pending' end,
    sent_at = case when p_ok then now() end, external_ref = coalesce(p_external_ref, external_ref),
    last_error = case when p_ok then null else left(p_error, 1000) end
  where id = p_id and status = 'sending'
$$;

-- Monthly reconciliation (FDY-376 §4): record Anthropic's figure; >2% variance opens a question.
create or replace function public.agent_record_reconciliation(p_month date, p_anthropic_usd numeric, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_logged numeric; v_var numeric; v_q bigint;
begin
  select coalesce(sum(cost_usd), 0) into v_logged from public.agent_calls
   where created_at >= date_trunc('month', p_month) and created_at < date_trunc('month', p_month) + interval '1 month';
  v_var := case when p_anthropic_usd = 0 then null else 100 * abs(v_logged - p_anthropic_usd) / p_anthropic_usd end;
  if v_var > 2 then
    insert into public.agent_questions (agent_key, kind, question, context, reversible)
    values ('platform', 'reconciliation',
      format('Agent cost for %s is off by %s%%: logged $%s vs Anthropic $%s. Usually means calls are not being logged. Investigate?',
             to_char(p_month, 'YYYY-MM'), round(v_var, 2), round(v_logged, 2), round(p_anthropic_usd, 2)),
      jsonb_build_object('month', p_month, 'logged_usd', v_logged, 'anthropic_usd', p_anthropic_usd), false)
    returning id into v_q;
  end if;
  insert into public.agent_cost_reconciliation (month, logged_usd, anthropic_usd, question_id, notes)
  values (date_trunc('month', p_month)::date, v_logged, p_anthropic_usd, v_q, p_notes)
  on conflict (month) do update set logged_usd = excluded.logged_usd, anthropic_usd = excluded.anthropic_usd,
     question_id = coalesce(excluded.question_id, agent_cost_reconciliation.question_id), notes = excluded.notes, run_at = now();
  return jsonb_build_object('logged_usd', v_logged, 'anthropic_usd', p_anthropic_usd, 'variance_pct', round(v_var, 3), 'question_id', v_q);
end $$;

-- Agents the worker should wake: enabled, work due, lease free.
create or replace function public.agent_due_agents()
returns table (agent_key text, pending int) language sql stable security definer set search_path = public as $$
  select i.agent_key, count(*)::int
  from public.agent_inbox i
  join public.agent_registry r using (agent_key)
  cross join public.agent_platform_flags f
  where i.status = 'pending' and i.available_at <= now() and r.enabled and f.agents_enabled
    and not exists (select 1 from public.agent_leases l where l.agent_key = i.agent_key and l.expires_at > now())
  group by i.agent_key order by min(i.id)
$$;

-- ───────────────────────────── the scheduler tick (pg_cron, every minute — P1-A) ─────────────────────────────

create or replace function public.agent_platform_tick()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t record;
  v_fired int := 0; v_lost int := 0; v_defaulted int := 0;
  l record; q record;
begin
  -- 1. Due timers → inbox. Schedules skip missed ticks (one event, not a flood).
  for t in select * from public.agent_timers where status = 'active' and next_due_at <= now()
           order by next_due_at for update skip locked loop
    perform public.agent_enqueue(t.agent_key, t.event_type,
      coalesce(t.normalized_key, 'timer:' || t.name) || case when t.kind = 'schedule' then ':' || extract(epoch from t.next_due_at)::bigint else '' end,
      t.payload || jsonb_build_object('timer_id', t.id, 'timer_name', t.name, 'due_at', t.next_due_at),
      'timer', now(), t.next_due_at);
    if t.kind = 'followup' then
      update public.agent_timers set status = 'fired', fire_count = fire_count + 1, last_fired_at = now() where id = t.id;
    else
      update public.agent_timers set fire_count = fire_count + 1, last_fired_at = now(),
             next_due_at = t.next_due_at + t.every * (floor(extract(epoch from (now() - t.next_due_at)) / extract(epoch from t.every)) + 1)
       where id = t.id;
    end if;
    v_fired := v_fired + 1;
  end loop;

  -- 2. Reap expired leases: run → lost, its events back to the queue.
  for l in delete from public.agent_leases where expires_at < now() returning * loop
    update public.agent_runs set status = 'lost', ended_at = now(), error = 'lease expired (reaped)'
     where id = l.run_id and status = 'running';
    perform public.agent_release_run_events(l.run_id, 'lease expired', false);
    v_lost := v_lost + 1;
  end loop;

  -- 3. Reversible questions past deadline take their default (S6-B); irreversible ones wait.
  for q in update public.agent_questions set status = 'defaulted', answer = default_answer, answered_by = 'default', answered_at = now()
            where status = 'open' and reversible and default_answer is not null and deadline < now()
            returning * loop
    if q.kind in ('approval','general') then
      perform public.agent_enqueue(q.agent_key, 'question_answered', 'question:' || q.id,
        jsonb_build_object('question_id', q.id, 'kind', q.kind, 'defaulted', true, 'answer', q.default_answer, 'run_id', q.run_id), 'question');
    end if;
    v_defaulted := v_defaulted + 1;
  end loop;

  return jsonb_build_object('timers_fired', v_fired, 'leases_reaped', v_lost, 'questions_defaulted', v_defaulted);
end $$;

-- ───────────────────────────── dashboard views (AOA-13 reads these) ─────────────────────────────

create view public.v_agent_dashboard with (security_invoker = true) as
select r.agent_key, r.aoa_id, r.agent_name, r.tier, r.autonomy_level, r.enabled, r.paused_reason, r.spec_version,
       r.budget_usd_month,
       public.agent_month_spend(r.agent_key) as spend_mtd_usd,
       case when r.budget_usd_month > 0 then round(100 * public.agent_month_spend(r.agent_key) / r.budget_usd_month, 1) end as budget_pct,
       (select count(*) from public.agent_inbox i where i.agent_key = r.agent_key and i.status = 'pending') as pending_events,
       (select count(*) from public.agent_inbox i where i.agent_key = r.agent_key and i.status = 'dead') as dead_events,
       (select count(*) from public.agent_runs x where x.agent_key = r.agent_key and x.started_at > now() - interval '30 days') as runs_30d,
       (select count(*) from public.agent_runs x where x.agent_key = r.agent_key and x.started_at > now() - interval '30 days' and x.status in ('failed','lost')) as failed_runs_30d,
       (select sum(x.outcome_units) from public.agent_runs x where x.agent_key = r.agent_key and x.started_at >= date_trunc('month', now())) as outcomes_mtd,
       r.outcome_unit,
       case when (select sum(x.outcome_units) from public.agent_runs x where x.agent_key = r.agent_key and x.started_at >= date_trunc('month', now())) > 0
            then round(public.agent_month_spend(r.agent_key) / (select sum(x.outcome_units) from public.agent_runs x where x.agent_key = r.agent_key and x.started_at >= date_trunc('month', now())), 4) end as cost_per_outcome_mtd,
       (select count(*) from public.agent_calls c where c.agent_key = r.agent_key and c.cost_usd is null and not c.deterministic) as unpriced_calls,
       (select count(*) from public.agent_questions q where q.agent_key = r.agent_key and q.status = 'open') as open_questions,
       r.last_run_at
from public.agent_registry r;

create view public.v_agent_model_usage_month with (security_invoker = true) as
select date_trunc('month', created_at)::date as month, agent_key, model, effort, batch, deterministic,
       count(*) as calls,
       count(*) filter (where escalated_from_model is not null or escalated_from_effort is not null) as escalated_calls,
       sum(input_tokens) as input_tokens, sum(cache_write_5m_tokens) as cache_write_5m_tokens,
       sum(cache_write_1h_tokens) as cache_write_1h_tokens, sum(cache_read_tokens) as cache_read_tokens,
       sum(output_tokens) as output_tokens, sum(cost_usd) as cost_usd
from public.agent_calls group by 1, 2, 3, 4, 5, 6;

create view public.v_agent_scheduler_lag with (security_invoker = true) as
select count(*) as timer_events_24h,
       percentile_cont(0.5)  within group (order by extract(epoch from created_at - scheduled_for)) as p50_lag_s,
       percentile_cont(0.95) within group (order by extract(epoch from created_at - scheduled_for)) as p95_lag_s,
       max(extract(epoch from created_at - scheduled_for)) as max_lag_s
from public.agent_inbox where scheduled_for is not null and created_at > now() - interval '24 hours';

-- ───────────────────────────── lock down ─────────────────────────────

do $$
declare t text;
begin
  foreach t in array array['agent_platform_flags','agent_registry','agent_runs','agent_leases','agent_inbox','agent_timers',
    'agent_memory','agent_memory_history','agent_questions','agent_outbox','agent_model_prices','agent_model_routing',
    'agent_calls','agent_routing_tests','agent_cost_reconciliation'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
  foreach t in array array['academy_agent_staff','v_agent_model_routing_current','v_agent_dashboard','v_agent_model_usage_month','v_agent_scheduler_lag'] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to service_role', t);
  end loop;
end $$;
grant insert, update, delete on public.academy_agent_staff to service_role;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'agent\_%' escape '\') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- Verification gate: refuse to commit unless the shape is exactly what was proven.
do $$
begin
  if (select count(*) from public.agent_registry) <> 14 then raise exception 'gate: agent_registry has % rows, expected 14', (select count(*) from public.agent_registry); end if;
  if (select count(*) from public.academy_agent_staff) <> 6 then raise exception 'gate: academy_agent_staff view has % rows, expected 6', (select count(*) from public.academy_agent_staff); end if;
  if (select count(*) from public.agent_registry where enabled or autonomy_level <> 'L0') <> 0 then raise exception 'gate: an agent starts enabled or above L0'; end if;
  if (select count(*) from public.agent_model_prices) <> 5 then raise exception 'gate: expected 5 price rows'; end if;
  if has_table_privilege('anon', 'public.agent_registry', 'select') or has_table_privilege('authenticated', 'public.agent_calls', 'select')
     or has_table_privilege('anon', 'public.academy_agent_staff', 'select') then raise exception 'gate: anon/authenticated can read agent tables'; end if;
  if has_function_privilege('anon', 'public.agent_begin_run(text,text,integer,text)', 'execute') then raise exception 'gate: anon can execute agent RPCs'; end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relname like 'agent\_%' escape '\' and c.relkind = 'r' and not c.relrowsecurity) then
    raise exception 'gate: an agent_* table has RLS off'; end if;
end $$;

-- P1-A: the scheduler. Plain SQL in pg_cron: no HTTP hop, no token.
select cron.schedule('agent-platform-tick', '* * * * *', $$select public.agent_platform_tick()$$);

commit;
