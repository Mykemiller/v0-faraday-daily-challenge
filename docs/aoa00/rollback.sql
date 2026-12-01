-- FDY-376 rollback for 20261201203230_aoa00_agent_platform + 20261201203407.
-- Run as one transaction. Retires (does not destroy): functions renamed + revoked
-- (repo rule: never DROP FUNCTION), tables renamed, ledger rows kept.
begin;
select cron.unschedule('agent-platform-tick');

drop view if exists public.academy_agent_staff;
alter table public.academy_agent_staff_legacy_20261201 rename to academy_agent_staff;
-- Copy back anything written through the view since 2026-12-01 (last_run_at etc.).
update public.academy_agent_staff s set last_run_at = r.last_run_at, activation_status = r.activation_status,
       activation_trigger = r.activation_trigger, cadence = r.cadence
  from public.agent_registry r where r.academy_staff_id = s.id;

drop view if exists public.v_agent_dashboard, public.v_agent_model_usage_month, public.v_agent_scheduler_lag,
                    public.v_agent_model_routing_current;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'agent\_%' escape '\' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    execute format('alter function %s rename to %I', f.sig, 'retired_fdy376_' || f.proname);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['agent_platform_flags','agent_registry','agent_runs','agent_leases','agent_inbox','agent_timers',
    'agent_memory','agent_memory_history','agent_questions','agent_outbox','agent_model_prices','agent_model_routing',
    'agent_calls','agent_routing_tests','agent_cost_reconciliation'] loop
    execute format('alter table public.%I rename to %I', t, 'retired_fdy376_' || t);
  end loop;
end $$;
commit;
