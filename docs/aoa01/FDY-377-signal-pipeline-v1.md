# FDY-377 · AOA-01 · Signal Pipeline Agent v1.0 — build + prod evidence

Stamped 2026-12-01 15:15 CT. Runs on the AOA-00 platform (FDY-376). Stage reached: **Build** (FDY-375 stage 5). The agent is registered, routed and wired but `enabled = false`; Replay and Shadow are next.

## Premises re-measured (2026-12-01 14:55 CT) — four were wrong

| FDY-377 said (2026-11-14) | Measured | Consequence |
|---|---|---|
| "The failure counter is frozen" → Q2 first job: fix the failure path | **False.** source-poller v1.9 already increments `consecutive_failures`, skips transient errors and sets `error` at 5 strikes. Of 9,626 active poller sources only 2,629 were *fetched at all* in 7 days, so the counter never gets a chance to move. | Real first job = **throughput**: the run lane processes ~1,300–1,850/day (80 per hourly run, 35–60 s of a 95 s budget) against ~2,490/day of cadence demand. 7,001 sources were due. Fix: second poller run at :42 (capacity 1,920 → 3,840/day). |
| Q1 health = `last_ok_at` within `expected_cadence` + grace | `expected_cadence` NULL on 9,609 of 9,626 poller rows; the `cadence` text column is populated | `fn_effective_cadence(cadence, expected_cadence)` derives it; `expected_cadence` still wins when set. Not backfilled: two staleness checks read it. |
| Q4 triage by `last_downstream_at` | Set on 4 active rows | Impact order falls back to `last_artifact_at`. |
| ~29% fresh | **47.52%** under Q1-A (4,682 / 9,853 with a cadence) | The 29% was "any OK fetch in 7 days", a different measure. Baseline for the 80% target is now sweep #1. |

Also: only 42 of the 222 `error` sources have a `feed_url`; 180 have none.

## What shipped

**Applied to prod** — `20261201205809_aoa01_signal_pipeline.sql` at 2026-12-01 21:00:50 UTC:

- `fn_effective_cadence`, `v_source_health` (healthy / stale / failing / error / unknown_cadence, `due`, `impact_rank`), `v_idf_subdomain_feed_health` (Q5 floor of 2 healthy feeds).
- `signal_pipeline_sweeps` + `fn_signal_pipeline_sweep()` — the deterministic hourly sweep; the time series for the outcome measure. Anomalies: freshness drop ≥ 5 pts, new errors, more subdomains below the floor, poller < 12 runs/24 h.
- Trigger `trg_source_registry_signal_pipeline_event` → `source.failed` inbox event on the transition into 3 strikes or `error`. Exception-safe: an enqueue failure never breaks the poller's write.
- AOA-00 scheduler patch (asserted `replace()` on the deployed body): a disabled agent's schedules roll forward without enqueueing; its follow-ups wait.
- Routing (5 rows, FDY-377 table), timers (hourly `freshness-sweep` at :05, daily `coverage-report` 12:00 UTC = 06:00 CST), `spec_version = v1.0`.
- pg_cron job 472 `source-poller-run-b` at `42 * * * *`.

**App (this PR):** `src/lib/agent-platform/agents/signal-pipeline.ts` registered in `AGENT_HANDLERS`; `@anthropic-ai/sdk` 1.16.0 added. Sonnet/Opus calls use server-side `fallbacks: "default"`; Haiku has none. The handler never writes to `source_registry` (read + report).

## Verification

| Check | Result |
|---|---|
| AOA-01 PGlite harness (`scripts/aoa01/pglite-harness.mjs`) | **39/39** |
| Platform + handler tests (`npm run test:agent-platform`) | **26/26** |
| `tsc --noEmit` | 17 errors, all pre-existing (identical to main); 0 in new code |
| Function bodies prod vs repo | 4/4 identical (comment-insensitive md5) |
| First live sweep (21:01 UTC) | 9,883 sources · 47.52% fresh · 222 error · 0 failing · 29 unknown cadence · 7,036 due · 20/117 subdomains below floor · poller 24 runs / 1,721 processed |
| Code-only classifier on the 42 errored feeds with a URL | **40/42 settled without a model** (14 recovered, 13 auth/blocked, 6 dead URL, 3 schema change, 1 each rate-limited / upstream / timeout / network); 2 ambiguous → Haiku |
| Advisor delta (security) | +1 `rls_enabled_no_policy` INFO (`signal_pipeline_sweeps`, intended); no new WARN/ERROR |
| Inbox after apply | 0 events (agent disabled; schedules roll forward silently) |

## Findings for follow-up

1. **14 sources in `error` serve a valid feed today.** `error` is a dead end: verify only re-probes `registered`, and run only polls `active`. Reactivating them is a source write. That's Q3's "retry", but FDY-375 keeps this agent at L0 until Shadow, so it's listed, not done.
2. **180 of 222 `error` rows have no `feed_url`**: they can never be polled; they need a URL or retirement.
3. **No per-fetch history exists** (the poller keeps only `last_fetch_at`; `automation_health_log` keeps run totals, not per-source results). FDY-377's Replay ("30 days of fetch history, catch 95%") cannot be run on past data. `signal_pipeline_sweeps` starts the history from today; Replay can use it after 30 days, or the poller can log per-source outcomes.
4. **13 feeds answered 401/403 to a plain GET.** That is probably bot-blocking rather than dead auth; the Supabase poller's egress may see it differently.
5. **GDELT drafts (Q6) not written.** Adding `source_registry` rows needs Counsel's licensing check (FDY-377 Trust measure), and the verify lane would probe any `registered` poller row.
6. **Batch API deferred** for the report and self-review: 1 call/day, routing rows say so.
7. **Agent worker returns 503 until `CRON_SECRET` is set** (#229).

## Rollback

`docs/aoa01/rollback.sql`.
