-- FDY-376 follow-up: pin search_path on agent_compute_cost (advisor
-- function_search_path_mutable WARN raised by 20261201203230_aoa00_agent_platform).
-- Body unchanged. Rollback: alter function ... reset search_path;
alter function public.agent_compute_cost(public.agent_model_prices, bigint, bigint, bigint, bigint, bigint, boolean)
  set search_path = public;
