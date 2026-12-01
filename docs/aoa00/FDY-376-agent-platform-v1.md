# FDY-376 · AOA-00 · Agent Platform v1.0 — build + prod evidence

Stamped 2026-12-01 14:35 CT. Parent: FDY-375 (Always On Faraday Agents).

## What shipped

**Database (applied to prod `ycadmmngkdhvpcsrcuaq`):**

| Migration | Applied (UTC) | What |
|---|---|---|
| `20261201203230_aoa00_agent_platform.sql` | 2026-12-01 20:32 | 15 tables, 26 functions, 5 views, pg_cron job `agent-platform-tick` (jobid 471, every minute) |
| `20261201203407_aoa00_compute_cost_search_path.sql` | 2026-12-01 20:34 | pins `search_path` on `agent_compute_cost` (advisor WARN raised by the first file) |

The five primitives plus ledger/registry:

- **Registry + kill switch:** `agent_registry` (14 rows: 6 academy staff + AOA-00..06 + AOA-12), `agent_platform_flags` (global switch). Every agent ships `enabled=false`, `L0`.
- **Inbox:** `agent_inbox` with dedupe on (agent, event_type, normalized_key) among *pending* rows; a repeat while an event is claimed is a new event, so no mid-run update is lost. Failures back off (2^n min, cap 60), die visibly at 5 attempts.
- **Lease:** `agent_leases`, 15 min + heartbeat. One worker per agent. Expired leases are reaped by the tick or taken over by the next `agent_begin_run`; their events are re-offered immediately.
- **Timers:** `agent_timers` (follow-ups + schedules); `agent_platform_tick()` pushes due ones into the inbox, skipping missed schedule ticks (one event, not a flood) and stamping `scheduled_for` so lag is measurable (`v_agent_scheduler_lag`).
- **Memory:** `agent_memory` (file-style paths, record pointers, optimistic versions) + `agent_memory_history`.
- **Outbox + approvals:** `agent_outbox` (Shadow rows are `suppressed_shadow`, never delivered), `agent_questions` (reversible questions take their default at the deadline; irreversible ones never do; answers come back as inbox events).
- **Run ledger + cost:** `agent_runs`, `agent_calls` (five token counts, cost at write time from the price row in effect), `agent_model_prices` (5 rows), `agent_model_routing` (append-only, reason required), `agent_routing_tests`, `agent_cost_reconciliation`.
- **Budgets:** warn at 80% (reversible question, defaults to "acknowledged"), pause at 100% via the kill switch with an `unpause` question that has no default.
- **Fable gate:** `agent_authorize_model` requires an approved, unused `fable_use` question; single-use.
- **Leak scan:** trigger on memory, outbox, questions, inbox and run actions/errors rejects Anthropic/Supabase/JWT/AWS/GitHub/Linear/Notion/Slack/Resend/Stripe keys and PEM blocks.
- **Security:** RLS on every table, no policies; anon/authenticated revoked on every table, view and function; service_role only.
- **Compatibility:** `academy_agent_staff` is now an auto-updatable view over `agent_registry` (S11-A); the old table is `academy_agent_staff_legacy_20261201`. Nothing in code, views, functions or cron read it (measured 14:20 CT).

**Worker SDK (this PR, engine repo):** `src/lib/agent-platform/{usage,client,runner,handlers}.ts` and `GET /api/cron/agent-worker` (every 5 min). The platform owns lifecycle, routing, Fable gate, usage logging and kill switch; each agent supplies a handler and its own Claude call (`invoke`), so no model name lives in platform code. `AGENT_HANDLERS` is empty: the cron is a no-op until AOA-01 registers.

## Verification

| Check | Result |
|---|---|
| PGlite harness (`scripts/aoa00/pglite-harness.mjs`) | **92/92** — caught 3 real defects before apply (NULL outcome slipping the three-outcome check; dead-lease events invisible to the next worker; dedupe merging into claimed rows) |
| Enum premise | migration assumed `academy_agent_status`; live type is `public.academy_activation_status` — corrected before apply |
| Worker SDK tests (`npm run test:agent-platform`) | **13/13** |
| `tsc --noEmit` | 0 errors |
| Function bodies prod vs repo | 26/26 identical (comment-insensitive md5, `scripts/aoa00/fn-hashes.mjs`) |
| Live smoke in a rolled-back transaction | dedupe merged 2→1 event · run in `shadow` · second worker `lease_held` · Sonnet 1M in + 100K out = **$3.00** · outbox `suppressed_shadow` · timer fired · anon on `academy_agent_staff` and authenticated on `agent_registry` → **42501** |
| Post-smoke residue | 0 runs / 0 inbox / 0 calls / 0 outbox / 0 timers / 0 questions; 0 agents enabled |
| pg_cron | job 471 `* * * * *` active; first run 20:33:00 UTC `succeeded` |
| Advisor delta (security) | +15 `rls_enabled_no_policy` INFO (the 15 new tables, intended) · the WARN on `agent_compute_cost` fixed by the follow-up file · nothing else. `advisors-before.json` / `advisors-after.json` |
| Role probe change | `academy_agent_staff` for anon/authenticated: 0 rows (RLS, no policy) → permission denied. Intended tightening; no reader existed. |

## Rollback

`docs/aoa00/rollback.sql` — unschedules the tick, retires functions by rename + revoke (repo rule: never `DROP FUNCTION`), drops the views, restores `academy_agent_staff`. Tables are left in place (rename-only) so no ledger data is destroyed.

## Not in this slice (P8-B order) — follow-ons

1. **Outbox sinks** (Notion status log / Questions for Myke block, Linear mirror) — the claim/mark contract is live; sinks need the Notion + Linear tokens in Vercel.
2. **Credential proxy** (S8-B / P10-B) — one Anthropic key per agent; `agent_calls.api_key_ref` is ready for the label.
3. **Monthly reconciliation fetcher** — `agent_record_reconciliation()` is live; pulling Anthropic's Usage & Cost Analytics API needs an admin credential (Tier 3).
4. **Eval harness extension** (P4-B, extend `scripts/live-agent-eval.mjs`) and downshift-test runner writing `agent_routing_tests`.
5. **Notion "Agent Performance" hub** (P6-A).
6. **Fable cache prices** are derived (1.25×/2×/0.05× of input, the Opus/Sonnet ratios); confirm against the price page.
