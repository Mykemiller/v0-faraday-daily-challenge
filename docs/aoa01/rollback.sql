-- FDY-377 rollback for 20261201210050_aoa01_signal_pipeline. One transaction.
-- Retires (repo rule: never DROP FUNCTION); sweep history kept.
begin;
select cron.unschedule('source-poller-run-b');
drop trigger if exists trg_source_registry_signal_pipeline_event on public.source_registry;
update public.agent_timers set status = 'cancelled' where agent_key = 'signal-pipeline' and status = 'active';
drop view if exists public.v_idf_subdomain_feed_health;
drop view if exists public.v_source_health;
alter table public.signal_pipeline_sweeps rename to retired_fdy377_signal_pipeline_sweeps;
alter function public.fn_signal_pipeline_sweep(uuid) rename to retired_fdy377_fn_signal_pipeline_sweep;
revoke all on function public.retired_fdy377_fn_signal_pipeline_sweep(uuid) from service_role;
alter function public.trg_source_registry_signal_pipeline_event() rename to retired_fdy377_trg_source_registry_signal_pipeline_event;
alter function public.fn_effective_cadence(text, interval) rename to retired_fdy377_fn_effective_cadence;
-- Scheduler patch: restore the AOA-00 loop header.
do $$
declare v_def text := pg_get_functiondef('public.agent_platform_tick()'::regprocedure);
        v_start int := position('  -- AOA-01 patch (FDY-377)' in v_def);
        v_end int := position('for update of tm skip locked loop' in v_def) + length('for update of tm skip locked loop');
begin
  if v_start = 0 then raise notice 'patch not present'; return; end if;
  execute overlay(v_def placing '  for t in select * from public.agent_timers where status = ''active'' and next_due_at <= now()
           order by next_due_at for update skip locked loop' from v_start for v_end - v_start);
end $$;
-- Routing rows are append-only: supersede rather than delete.
commit;
