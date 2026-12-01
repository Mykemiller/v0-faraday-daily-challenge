-- FDY-376 harness stub: the minimum of the live schema the AOA-00 migration touches.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;

create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values (p_name, p_schedule, p_command) returning jobid $$;

create type public.academy_activation_status as enum ('active','staged','deferred');
create table public.academy_agent_staff (
  id uuid primary key default gen_random_uuid(), agent_name text not null, call_sign text not null, function text not null,
  activation_status public.academy_activation_status not null, activation_trigger text, cadence text, last_run_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table public.academy_agent_staff enable row level security;
insert into public.academy_agent_staff (id, agent_name, call_sign, function, activation_status, cadence) values
  ('00000000-0000-0000-0000-0000000000a1','Argus','Argus','Editorial Review','active','Per course'),
  ('00000000-0000-0000-0000-0000000000a2','Ariadne','Adriane','Catalog & Metadata Steward','active','Continuous'),
  ('00000000-0000-0000-0000-0000000000a3','Gutenberg','Gute','LearnWorlds API publisher','active','On approval'),
  ('00000000-0000-0000-0000-0000000000a4','Hermes','Hermes','Enrollment & Revenue Analytics','active','Weekly'),
  ('00000000-0000-0000-0000-0000000000a5','Scheherazade','Scheh','Course Production','active','Per sprint'),
  ('00000000-0000-0000-0000-0000000000a6','Sibyl','Sybil','Course Scout','active','Weekly');
