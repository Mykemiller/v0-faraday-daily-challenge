// FDY-377 · AOA-01 local harness: AOA-00 platform + AOA-01 migration on PGlite.
// Run:  PGLITE_DIR=~/.cache/lo-pglite node scripts/aoa01/pglite-harness.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const pgliteDir = (process.env.PGLITE_DIR || path.join(os.homedir(), ".cache/lo-pglite")).replace(/^~/, os.homedir());
const { PGlite } = createRequire(path.join(pgliteDir, "package.json"))("@electric-sql/pglite");
const MIG = (f) => fs.readFileSync(path.join(ROOT, "supabase/migrations", f), "utf8");

const db = new PGlite();
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0];
let pass = 0, fail = 0;
const ok = (c, label, detail) => { if (c) { pass++; console.log(`  ✓ ${label}`); } else { fail++; console.log(`  ✗ ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`); } };
const throws = async (sql, re, label) => { try { await q(sql); ok(false, label, "did not raise"); } catch (e) { ok(re.test(String(e.message)), label, e.message); } };

await db.exec(fs.readFileSync(path.join(ROOT, "scripts/aoa00/pglite-stub.sql"), "utf8"));
await db.exec(fs.readFileSync(path.join(HERE, "pglite-stub.sql"), "utf8"));
await db.exec(MIG("20261201203230_aoa00_agent_platform.sql"));
await db.exec(MIG("20261201203407_aoa00_compute_cost_search_path.sql"));

// fixtures: 2 healthy daily, 1 stale weekly, 1 failing, 1 error, 1 unknown cadence, 1 paused (excluded)
await db.exec(`
  insert into faraday_subdomains (subdomain_code, domain_code, display_name) values ('D1.1','D1','Chips'),('D2.1','D2','Power'),('D3.1','D3','Water');
  insert into source_registry (source_key, fetcher, subsystem, status, cadence, last_fetch_at, last_ok_at, last_artifact_at, consecutive_failures, idf_subdomains) values
    ('a', 'source-poller','poller','active','daily',  now()-interval '2 hours', now()-interval '2 hours', now()-interval '1 day',   0, '{D1.1}'),
    ('b', 'source-poller','poller','active','daily',  now()-interval '30 hours',now()-interval '30 hours',now()-interval '2 days',  0, '{D1.1,D2.1}'),
    ('c', 'source-poller','poller','active','weekly', now()-interval '20 days', now()-interval '20 days', now()-interval '3 hours', 0, '{D2.1}'),
    ('d', 'source-poller','poller','active','daily',  now()-interval '1 hour',  now()-interval '9 days',  null,                    4, '{D3.1}'),
    ('e', 'source-poller','poller','error', 'daily',  now()-interval '1 hour',  now()-interval '40 days', null,                    5, '{}'),
    ('f', 'source-poller','poller','active','event_driven', null, null, null, 0, '{}'),
    ('g', 'source-poller','poller','paused','daily',  null, null, null, 0, '{D3.1}');
`);
await db.exec(MIG("20261201210050_aoa01_signal_pipeline.sql"));
console.log("migrations applied");

console.log("health model");
ok((await one("select fn_effective_cadence('weekly', null) = interval '7 days' x")).x, "weekly → 7 days");
ok((await one("select fn_effective_cadence('weekly', interval '2 days') = interval '2 days' x")).x, "expected_cadence wins when set");
ok((await one("select fn_effective_cadence('event_driven', null) is null x")).x, "event_driven has no cadence");
const h = Object.fromEntries((await q("select source_key, health from v_source_health")).map((r) => [r.source_key, r.health]));
ok(h.a === "healthy" && h.b === "healthy", "fetched within cadence + one cadence of grace → healthy", h);
ok(h.c === "stale", "weekly source 20 days old → stale", h);
ok(h.d === "failing" && h.e === "error" && h.f === "unknown_cadence", "failing / error / unknown cadence", h);
ok(h.g === undefined, "paused sources are out of scope");
ok((await one("select source_key from v_source_health order by impact_rank limit 1")).source_key === "c", "impact order: most recent artifact producer first (last_downstream_at unset)");
const cov = Object.fromEntries((await q("select subdomain_code, healthy_feeds::int n, below_floor from v_idf_subdomain_feed_health")).map((r) => [r.subdomain_code, r]));
ok(cov["D1.1"].n === 2 && !cov["D1.1"].below_floor, "D1.1 has 2 healthy feeds (at floor)", cov);
ok(cov["D2.1"].below_floor && cov["D3.1"].below_floor, "D2.1 / D3.1 below the 2-feed floor", cov);

console.log("deterministic sweep");
const s1 = (await one("select fn_signal_pipeline_sweep() s")).s;
ok(s1.sources === 6 && s1.healthy === 2 && s1.stale === 1 && s1.failing === 1 && s1.errored === 1 && s1.unknown_cadence === 1, "counts", s1);
ok(Number(s1.fresh_pct) === 40, "fresh_pct = healthy / with_cadence (2/5)", s1.fresh_pct);
ok(s1.subdomains_below_floor === 2, "2 subdomains below floor");
ok(s1.top_stale.length === 3 && s1.top_stale[0].source_key === "c", "top stale list by impact", s1.top_stale);
ok(s1.anomalies.some((a) => a.kind === "poller_stalled"), "no poller runs in 24h → poller_stalled anomaly", s1.anomalies);
await q("insert into automation_health_log (crawler_id, run_started_at, notes) select 'source-poller_v1.9', now() - (g || ' hours')::interval, 'mode=run processed=80/80 ok=80' from generate_series(0,23) g");
await q("update source_registry set last_ok_at = now() - interval '5 days', updated_at = now() where source_key = 'a'");
await q("update source_registry set status = 'error', updated_at = now() where source_key = 'b'");
const s2 = (await one("select fn_signal_pipeline_sweep() s")).s;
ok(s2.poller_runs_24h === 24 && s2.poller_processed_24h === 1920, "poller throughput read from automation_health_log", s2);
ok(s2.anomalies.some((a) => a.kind === "freshness_drop"), "freshness drop ≥5 pts flagged", s2.anomalies);
ok(s2.anomalies.some((a) => a.kind === "new_errors" && a.count === 1), "new error since last sweep flagged", s2.anomalies);
ok(!s2.anomalies.some((a) => a.kind === "poller_stalled"), "poller healthy → no stall anomaly");
ok((await one("select count(*)::int n from signal_pipeline_sweeps")).n === 2, "sweeps recorded");

console.log("failure events");
const before = (await one("select count(*)::int n from agent_inbox where agent_key='signal-pipeline' and event_type='source.failed'")).n;
ok(before === 1, "status → error (source b) enqueued one source.failed event", before);
await q("update source_registry set consecutive_failures = 2 where source_key = 'c'");
ok((await one("select count(*)::int n from agent_inbox where normalized_key='c'")).n === 0, "2 strikes: no event");
await q("update source_registry set consecutive_failures = 3 where source_key = 'c'");
ok((await one("select count(*)::int n from agent_inbox where normalized_key='c'")).n === 1, "crossing 3 strikes enqueues");
await q("update source_registry set consecutive_failures = 4 where source_key = 'c'");
ok((await one("select count(*)::int n from agent_inbox where normalized_key='c'")).n === 1, "4th strike: no duplicate");
await q("update source_registry set consecutive_failures = 0 where source_key = 'c'");
await q("update source_registry set consecutive_failures = 3 where source_key = 'c'");
const c = await one("select count(*)::int n, max(duplicate_count) d from agent_inbox where normalized_key='c'");
ok(c.n === 1 && c.d === 1, "re-failure while still pending merges (dedupe)", c);
await q("update source_registry set feed_url = 'https://x/?k=sk-ant-api03-abcdefghijklmnopqrstuv', consecutive_failures = 3 where source_key = 'a'");
ok((await one("select consecutive_failures from source_registry where source_key='a'")).consecutive_failures === 3, "enqueue rejected by leak scan never breaks the poller's own write");
ok((await one("select count(*)::int n from agent_inbox where normalized_key='a'")).n === 0, "…and nothing was enqueued for it");

console.log("scheduler patch: disabled agent");
ok((await one("select count(*)::int n from agent_timers where agent_key='signal-pipeline' and status='active'")).n === 2, "two schedules registered (sweep, coverage report)");
await q("update agent_timers set next_due_at = now() - interval '3 hours' where agent_key='signal-pipeline' and name='freshness-sweep'");
await q("select agent_set_timer('signal-pipeline','followup','recheck-c', now() - interval '1 minute')");
const t1 = (await one("select agent_platform_tick() t")).t;
ok(t1.timers_fired === 0, "disabled agent: nothing fires", t1);
ok((await one("select next_due_at > now() x from agent_timers where name='freshness-sweep' and status='active'")).x, "its schedule rolled forward silently");
ok((await one("select count(*)::int n from agent_inbox where agent_key='signal-pipeline' and event_type in ('sweep','timer')")).n === 0, "no sweep events piled up");
ok((await one("select status from agent_timers where name='recheck-c'")).status === "active", "its follow-up waits");
await q("update agent_registry set enabled = true where agent_key='signal-pipeline'");
const t2 = (await one("select agent_platform_tick() t")).t;
ok(t2.timers_fired === 1 && (await one("select status from agent_timers where name='recheck-c'")).status === "fired", "once enabled, the waiting follow-up fires", t2);
await q("update agent_timers set next_due_at = now() - interval '1 minute' where name='freshness-sweep' and status='active'");
await q("select agent_platform_tick()");
ok((await one("select count(*)::int n from agent_inbox where event_type='sweep'")).n === 1, "enabled agent: hourly sweep event enqueued");
await q("update agent_registry set enabled = false where agent_key='signal-pipeline'");

console.log("config");
const routes = Object.fromEntries((await q("select step, model, deterministic from v_agent_model_routing_current where agent_key='signal-pipeline'")).map((r) => [r.step, r]));
ok(Object.keys(routes).length === 5 && routes.sweep.deterministic && routes.classify_failure.model === "claude-haiku-5-5" && routes.diagnose_fetcher.model === "claude-sonnet-5-5", "routing table matches FDY-377", routes);
ok((await one("select spec_version from agent_registry where agent_key='signal-pipeline'")).spec_version === "v1.0", "spec v1.0");
ok((await one("select count(*)::int n from cron.job where jobname='source-poller-run-b' and schedule='42 * * * *'")).n === 1, "second poller run scheduled at :42");
ok((await one("select has_table_privilege('anon','public.v_source_health','select') x")).x === false, "anon cannot read v_source_health");
ok((await one("select has_function_privilege('anon','public.fn_signal_pipeline_sweep(uuid)','execute') x")).x === false, "anon cannot run the sweep");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
