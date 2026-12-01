// FDY-376 · AOA-00 local harness. Applies the platform migration to an in-memory
// Postgres (PGlite) over a stub of the live schema and exercises every RPC.
//
// Run:  PGLITE_DIR=~/.cache/lo-pglite node scripts/aoa00/pglite-harness.mjs
// (PGLITE_DIR = any folder whose node_modules holds @electric-sql/pglite; it is
// deliberately not a project dependency.)
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const pgliteDir = (process.env.PGLITE_DIR || path.join(os.homedir(), ".cache/lo-pglite")).replace(/^~/, os.homedir());
const { PGlite } = createRequire(path.join(pgliteDir, "package.json"))("@electric-sql/pglite");

const MIGRATION = path.join(ROOT, "supabase/migrations/20261201203230_aoa00_agent_platform.sql");
const db = new PGlite();
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0];
let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`); }
};
const throws = async (sql, re, label) => {
  try { await q(sql); ok(false, label, "did not raise"); }
  catch (e) { ok(re.test(String(e.message)), label, e.message); }
};

await db.exec(fs.readFileSync(path.join(HERE, "pglite-stub.sql"), "utf8"));
await db.exec(fs.readFileSync(MIGRATION, "utf8"));
await db.exec(fs.readFileSync(path.join(ROOT, "supabase/migrations/20261201203407_aoa00_compute_cost_search_path.sql"), "utf8"));
console.log("migration applied");

console.log("registry + compatibility view");
ok((await one("select count(*)::int n from agent_registry")).n === 14, "14 registry rows (6 academy + 8 AOA/platform)");
ok((await one("select count(*)::int n from agent_registry where enabled")).n === 0, "every agent starts disabled");
ok((await one("select count(*)::int n from agent_registry where autonomy_level <> 'L0'")).n === 0, "every agent starts at L0 Shadow");
ok((await one("select count(*)::int n from academy_agent_staff")).n === 6, "compat view returns the 6 academy rows");
ok((await one("select agent_key from agent_registry where academy_staff_id='00000000-0000-0000-0000-0000000000a1'")).agent_key === "argus", "academy ids preserved");
await q("update academy_agent_staff set last_run_at = now() where agent_name = 'Hermes'");
ok((await one("select last_run_at is not null x from agent_registry where agent_key='hermes'")).x, "update through the view lands on agent_registry");
await q("insert into academy_agent_staff (agent_name, call_sign, function, activation_status) values ('Test Muse','Muse','test','staged')");
ok((await one("select count(*)::int n from academy_agent_staff")).n === 7, "insert through the view works (key derived)");
await q("delete from academy_agent_staff where agent_name='Test Muse'");
ok((await one("select tier, budget_usd_month::float b from agent_registry where agent_key='signal-pipeline'")).b === 50, "Tier 1 budget $50");
ok((await one("select budget_usd_month::float b from agent_registry where agent_key='ariadne'")).b === 25, "Tier 2 budget $25");
ok((await one("select budget_usd_month::float b from agent_registry where agent_key='hermes'")).b === 10, "Tier 3 budget $10");

console.log("kill switch");
const A = "signal-pipeline";
await q("select agent_enqueue($1,'source.stale','src:1','{}','test')", [A]);
ok((await one("select agent_begin_run($1,'w1') r", [A])).r.reason === "agent_disabled", "disabled agent refuses to run");
await q("update agent_registry set enabled = true where agent_key = $1", [A]);
await q("update agent_platform_flags set agents_enabled = false");
ok((await one("select agent_begin_run($1,'w1') r", [A])).r.reason === "global_kill_switch", "global flag stops every agent");
await q("update agent_platform_flags set agents_enabled = true");

console.log("inbox dedupe");
const id1 = (await one("select agent_enqueue($1,'source.stale','src:1','{\"v\":2}','test') id", [A])).id;
const id1b = (await one("select agent_enqueue($1,'source.stale','src:1','{\"v\":3}','test') id", [A])).id;
const id2 = (await one("select agent_enqueue($1,'source.stale','src:2','{}','test') id", [A])).id;
ok(id1 === id1b, "same (agent,event_type,key) merges into one open event");
ok(id2 !== id1, "different key is a new event");
const merged = await one("select duplicate_count, payload from agent_inbox where id=$1", [id1]);
ok(merged.duplicate_count === 2 && merged.payload.v === 3, "duplicate_count counted, latest payload kept", merged);

console.log("lease + claim");
const r1 = (await one("select agent_begin_run($1,'w1') r", [A])).r;
ok(r1.ok && r1.events.length === 2 && r1.mode === "shadow", "run starts in shadow and claims both events", r1);
const r2 = (await one("select agent_begin_run($1,'w2') r", [A])).r;
ok(r2.reason === "lease_held", "second worker is refused while the lease is held (no duplicate runs)", r2);
const id3 = (await one("select agent_enqueue($1,'source.stale','src:1','{}','test') id", [A])).id;
ok(id3 !== id1, "a repeat while the event is claimed is a NEW pending event (no update lost mid-run)", { id1, id3 });
ok((await one("select agent_heartbeat($1) h", [r1.run_id])).h.ok, "heartbeat extends the lease");

console.log("cost ledger");
const c1 = (await one("select agent_record_call($1,'triage','claude-opus-5-5', 1000000,0,0,0,0) c", [r1.run_id])).c;
ok(Number(c1.cost_usd) === 4, "Opus 1M input = $4.00", c1);
const c2 = (await one("select agent_record_call($1,'triage','claude-sonnet-5-5', 0,1000000,1000000,1000000,1000000) c", [r1.run_id])).c;
ok(Math.abs(Number(c2.cost_usd) - (2.5 + 4 + 0.1 + 10)) < 1e-9, "Sonnet: 5m write + 1h write + read + output", c2);
const c3 = (await one("select agent_record_call($1,'triage','claude-haiku-5-5', 50000,0,0,0,10000) c", [r1.run_id])).c;
ok(Math.abs(Number(c3.cost_usd) - (0.05 * 0.10 + 0.01 * 0.50)) < 1e-9, "Haiku ≤100K tier", c3);
const c4 = (await one("select agent_record_call($1,'triage','claude-haiku-5-5', 150000,0,0,0,10000) c", [r1.run_id])).c;
ok(Math.abs(Number(c4.cost_usd) - (0.15 * 0.50 + 0.01 * 2.50)) < 1e-9, "Haiku >100K tier", c4);
const c5 = (await one("select agent_record_call($1,'triage','claude-opus-5-5', 1000000,0,0,0,1000000, true) c", [r1.run_id])).c;
ok(Math.abs(Number(c5.cost_usd) - 12) < 1e-9, "Batch halves input + output ($24 → $12)", c5);
const c6 = (await one("select agent_record_call($1,'triage','gpt-imaginary', 100,0,0,0,100) c", [r1.run_id])).c;
ok(c6.cost_usd === null && c6.priced === false, "unknown model is logged unpriced, never dropped", c6);
const c7 = (await one("select agent_record_call($1,'dedupe','code', 0,0,0,0,0, false,null,null,null,null,null, true) c", [r1.run_id])).c;
ok(Number(c7.cost_usd) === 0, "deterministic step costs $0", c7);
const run = await one("select calls_count, cost_usd::float c, unpriced_calls, input_tokens::int i from agent_runs where id=$1", [r1.run_id]);
ok(run.calls_count === 7 && Math.abs(run.c - (4 + 16.6 + 0.01 + 0.1 + 12)) < 1e-6 && run.unpriced_calls === 1, "run rolls up calls, tokens and cost", run);

console.log("escalation cap");
await q("select agent_record_call($1,'judge','claude-opus-5-5',10,0,0,0,10,false,'high',null,'claude-sonnet-5-5',null,'low_confidence')", [r1.run_id]);
await q("select agent_record_call($1,'judge','claude-opus-5-5',10,0,0,0,10,false,'xhigh',null,null,'high','check_failed')", [r1.run_id]);
await throws(`select agent_record_call('${r1.run_id}','judge','claude-opus-5-5',10,0,0,0,10,false,null,null,'claude-opus-5-5',null,'again')`, /already escalated 2/, "third escalation of one step in one run is refused");

console.log("fable gate");
ok((await one("select agent_authorize_model($1,'deep','claude-fable-5-2') a", [r1.run_id])).a.reason === "fable_requires_approval", "Fable refused without an approved question");
const fq = (await one("insert into agent_questions (agent_key, kind, step, question) values ($1,'fable_use','deep','Use Fable for the deep brief?') returning id", [A])).id;
await q("select agent_answer_question($1, true, 'approved')", [fq]);
ok((await one("select agent_authorize_model($1,'deep','claude-fable-5-2') a", [r1.run_id])).a.ok, "Fable allowed once approved");
ok((await one("select agent_authorize_model($1,'deep','claude-fable-5-2') a", [r1.run_id])).a.ok === false, "approval is single-use");
ok((await one("select agent_authorize_model($1,'x','claude-sonnet-5-5') a", [r1.run_id])).a.ok, "non-Fable models need no approval");

console.log("end run — message in shadow");
const e1 = (await one("select agent_end_run($1,'succeeded','message','Repaired 2 sources') e", [r1.run_id])).e;
ok(e1.ok && e1.shadow, "run ended", e1);
ok((await one("select status from agent_outbox where id=$1", [e1.outbox_id])).status === "suppressed_shadow", "shadow output is logged, not delivered");
ok((await one("select count(*)::int n from agent_inbox where run_id=$1 and status='done'", [r1.run_id])).n === 2, "claimed events marked done");
ok((await one("select count(*)::int n from agent_inbox where id=$1 and status='pending'", [id3])).n === 1, "the mid-run repeat is still pending for the next run");
ok((await one("select count(*)::int n from agent_leases where agent_key=$1", [A])).n === 0, "lease released");
ok((await one("select agent_end_run($1,'succeeded','silent') e", [r1.run_id])).e.reason === "run_not_running", "ending twice returns run_not_running");
await throws(`select agent_end_run('${r1.run_id}','succeeded',null)`, /message, silent or ask_myke/, "a succeeded run must pick one of the three outcomes");

console.log("failed run requeues with backoff");
await q("select agent_enqueue($1,'source.stale','src:9','{}','test')", [A]);
const r3 = (await one("select agent_begin_run($1,'w1') r", [A])).r;
await q("select agent_end_run($1,'failed', p_error => 'boom')", [r3.run_id]);
const ev = await one("select status, attempts, available_at > now() later from agent_inbox where normalized_key='src:9'");
ok(ev.status === "pending" && ev.attempts === 1 && ev.later, "event back to pending, attempt 1, delayed", ev);
await q("update agent_inbox set attempts = 4, available_at = now() where normalized_key='src:9'");
const r4 = (await one("select agent_begin_run($1,'w1') r", [A])).r;
await q("select agent_end_run($1,'failed', p_error => 'boom again')", [r4.run_id]);
ok((await one("select status from agent_inbox where normalized_key='src:9'")).status === "dead", "5th failure → dead (visible, not dropped)");

console.log("partial failure");
await q("select agent_enqueue($1,'e','p:1','{}','t'), agent_enqueue($1,'e','p:2','{}','t')", [A]);
const r5 = (await one("select agent_begin_run($1,'w1') r", [A])).r;
const failId = r5.events.find((e) => e.normalized_key === "p:2").id;
await q("select agent_end_run($1,'succeeded','silent', p_failed_event_ids => array[$2::bigint], p_error => 'p2 bad')", [r5.run_id, failId]);
ok((await one("select status from agent_inbox where normalized_key='p:1'")).status === "done", "good event acked");
ok((await one("select status from agent_inbox where normalized_key='p:2'")).status === "pending", "failed event requeued");

console.log("timers + scheduler tick");
await q("select agent_set_timer($1,'followup','check-src-7', now() - interval '30 seconds')", [A]);
await q("select agent_set_timer($1,'schedule','daily-sweep', now() - interval '3 hours', interval '1 hour', 'sweep')", [A]);
const t1 = (await one("select agent_platform_tick() t")).t;
ok(t1.timers_fired === 2, "two due timers fired", t1);
ok((await one("select status from agent_timers where name='check-src-7'")).status === "fired", "follow-up fires once");
const sched = await one("select status, next_due_at > now() fut, next_due_at <= now() + interval '1 hour' near, fire_count from agent_timers where name='daily-sweep'");
ok(sched.status === "active" && sched.fut && sched.near && sched.fire_count === 1, "schedule skips missed ticks and rolls forward", sched);
ok((await one("select count(*)::int n from agent_inbox where event_type='sweep'")).n === 1, "one event for three missed ticks, not a flood");
ok((await one("select count(*)::int n from agent_inbox where source='timer' and scheduled_for is not null")).n === 2, "timer events carry scheduled_for (lag measurement)");
ok((await one("select count(*)::int n from v_agent_scheduler_lag where timer_events_24h = 2")).n === 1, "scheduler-lag view reads them");
ok((await one("select agent_platform_tick() t")).t.timers_fired === 0, "tick is idempotent");

console.log("lease reaper + takeover");
const r6 = (await one("select agent_begin_run($1,'w1') r", [A])).r;
await q("update agent_leases set expires_at = now() - interval '1 minute' where run_id=$1", [r6.run_id]);
ok((await one("select agent_platform_tick() t")).t.leases_reaped === 1, "expired lease reaped");
ok((await one("select status from agent_runs where id=$1", [r6.run_id])).status === "lost", "its run is marked lost");
ok((await one("select count(*)::int n from agent_inbox where run_id=$1 and status='claimed'", [r6.run_id])).n === 0, "its events returned to the queue");
ok((await one("select count(*)::int n from agent_inbox where agent_key=$1 and status='pending' and available_at <= now()", [A])).n > 0, "lost-lease events are re-offered immediately (no backoff)");
const r7 = (await one("select agent_begin_run($1,'w1') r", [A])).r;
await q("update agent_leases set expires_at = now() - interval '1 minute' where run_id=$1", [r7.run_id]);
const r8 = (await one("select agent_begin_run($1,'w2') r", [A])).r;
ok(r8.ok && (await one("select status from agent_runs where id=$1", [r7.run_id])).status === "lost", "begin_run takes over an expired lease and marks the old run lost", r8);
ok((await one("select agent_end_run($1,'succeeded','silent') e", [r7.run_id])).e.reason === "run_not_running", "the lost worker cannot end its run late");
await q("select agent_end_run($1,'succeeded','silent')", [r8.run_id]);

console.log("budget: warn 80, pause 100, resume is an approval");
const B = "jw-monitor";
await q("update agent_registry set enabled = true, budget_usd_month = 10 where agent_key=$1", [B]);
await q("select agent_enqueue($1,'brief.stale','c:1','{}','t'), agent_enqueue($1,'brief.stale','c:2','{}','t')", [B]);
const rb = (await one("select agent_begin_run($1,'w1', 1) r", [B])).r;
const w = (await one("select agent_record_call($1,'draft','claude-opus-5-5',2050000,0,0,0,0) c", [rb.run_id])).c;
ok(w.budget_state === "warned", "80% opens a budget_warning question", w);
ok((await one("select count(*)::int n from agent_questions where agent_key=$1 and kind='budget_warning' and status='open'", [B])).n === 1, "one warning");
await q("select agent_record_call($1,'draft','claude-opus-5-5',10000,0,0,0,0)", [rb.run_id]);
ok((await one("select count(*)::int n from agent_questions where agent_key=$1 and kind='budget_warning'", [B])).n === 1, "warning not repeated in the same month");
const p = (await one("select agent_record_call($1,'draft','claude-opus-5-5',500000,0,0,0,0) c", [rb.run_id])).c;
ok(p.budget_state === "paused", "100% pauses the agent", p);
const reg = await one("select enabled, paused_reason from agent_registry where agent_key=$1", [B]);
ok(!reg.enabled && reg.paused_reason === "budget_100", "kill switch flipped", reg);
const uq = await one("select id, reversible, default_answer from agent_questions where agent_key=$1 and kind='unpause' and status='open'", [B]);
ok(uq && !uq.reversible && uq.default_answer === null, "unpause question has no default — it waits for Myke", uq);
await q("select agent_end_run($1,'succeeded','silent')", [rb.run_id]);
ok((await one("select agent_begin_run($1,'w1') r", [B])).r.reason === "agent_disabled", "paused agent will not run");
await q("select agent_answer_question($1, true, 'resume, raise to $25')", [uq.id]);
ok((await one("select enabled from agent_registry where agent_key=$1", [B])).enabled, "approved unpause re-enables");
ok((await one("select agent_begin_run($1,'w1') r", [B])).r.reason === "budget_exhausted", "…but still refuses while spend ≥ budget (raise budget too)");
await q("update agent_registry set enabled = true, paused_reason = null, budget_usd_month = 25 where agent_key=$1", [B]);
const rb2 = (await one("select agent_begin_run($1,'w1') r", [B])).r;
ok(rb2.ok, "runs again after the budget is raised", rb2);

console.log("ask_myke + answers come back as events");
const ea = (await one(`select agent_end_run($1,'succeeded','ask_myke', p_question => '{"question":"Refresh Loudoun brief from the new docket?","reversible":true,"default_answer":"yes","deadline":"2020-01-01T00:00:00Z"}'::jsonb) e`, [rb2.run_id])).e;
ok(ea.question_id && (await one("select kind, channel, status from agent_outbox where question_id=$1", [ea.question_id])).channel === "notion_questions", "question row + outbox mirror", ea);
ok((await one("select agent_platform_tick() t")).t.questions_defaulted === 1, "reversible question past deadline takes its default");
ok((await one("select count(*)::int n from agent_inbox where agent_key=$1 and event_type='question_answered'", [B])).n === 1, "the default arrives as an inbox event");
const irr = (await one("insert into agent_questions (agent_key, question, deadline) values ($1,'Publish?', now() - interval '1 day') returning id", [B])).id;
await q("select agent_platform_tick()");
ok((await one("select status from agent_questions where id=$1", [irr])).status === "open", "irreversible question never defaults");
await throws(`insert into agent_questions (agent_key, question, reversible, default_answer) values ('${B}','x', false, 'yes')`, /check/i, "an irreversible question cannot carry a default");

console.log("memory");
ok((await one("select agent_memory_write($1,'notes.md','first') v", [A])).v === 1, "memory v1");
ok((await one("select agent_memory_write($1,'notes.md','second', '[{\"table\":\"source_registry\",\"id\":\"x\"}]', 1) v", [A])).v === 2, "optimistic write v2");
await throws(`select agent_memory_write('${A}','notes.md','stale', '[]', 1)`, /version conflict/, "stale expected_version refused");
ok((await one("select count(*)::int n from agent_memory_history where agent_key=$1 and path='notes.md'", [A])).n === 1, "prior version archived");
await throws(`select agent_memory_write('${A}','../etc.md','x')`, /check/i, "path traversal refused");
await throws(`select agent_memory_write('${A}','lessons.md','key is sk-ant-api03-abcdefghijklmnopqrstuv')`, /leak scan/, "leak scan rejects a raw Anthropic key in memory");
await throws(`select agent_enqueue('${A}','x','k','{"tok":"eyJhbGciOiJIUzI1NiIs.eyJyb2xlIjoic2VydmljZV9y.abcdefghijklmnop"}','t')`, /leak scan/, "leak scan rejects a JWT in an event payload");

console.log("routing is data, append-only");
await q("insert into agent_model_routing (agent_key, step, model, effort, change_reason) values ($1,'triage','claude-haiku-5-5','low','initial table from FDY-377')", [A]);
await q("insert into agent_model_routing (agent_key, step, model, effort, change_reason, effective_from) values ($1,'triage','claude-sonnet-5-5','medium','upshift after evals', now() + interval '1 second')", [A]);
ok((await one("select model from v_agent_model_routing_current where agent_key=$1 and step='triage'", [A])).model === "claude-haiku-5-5", "future row not yet in effect");
await throws(`update agent_model_routing set model='x'`, /append-only/, "routing rows cannot be edited");
await throws(`insert into agent_model_routing (agent_key, step, model, change_reason) values ('${A}','s','m','')`, /check/i, "a routing change needs a reason");

console.log("reconciliation");
const month = (await one("select date_trunc('month', now())::date::text m")).m;
const logged = Number((await one("select sum(cost_usd)::float s from agent_calls")).s);
const rec = (await one("select agent_record_reconciliation($1::date, $2) r", [month, logged * 1.01])).r;
ok(rec.question_id === null, "≤2% variance opens nothing", rec);
const rec2 = (await one("select agent_record_reconciliation($1::date, $2) r", [month, logged * 1.5])).r;
ok(rec2.question_id !== null, ">2% variance opens a question for Myke", rec2);

console.log("dashboard views");
const dash = await one("select * from v_agent_dashboard where agent_key=$1", [A]);
ok(Number(dash.spend_mtd_usd) > 0 && Number(dash.unpriced_calls) === 1, "dashboard row carries spend and unpriced calls", dash);
ok((await q("select * from v_agent_model_usage_month where agent_key=$1", [A])).length >= 4, "model usage breakdown by model");

console.log("security");
ok((await one("select has_table_privilege('anon','public.agent_registry','select') x")).x === false, "anon cannot read agent_registry");
ok((await one("select has_table_privilege('authenticated','public.agent_calls','select') x")).x === false, "authenticated cannot read agent_calls");
ok((await one("select has_table_privilege('anon','public.academy_agent_staff','select') x")).x === false, "anon cannot read the compat view");
ok((await one("select has_function_privilege('anon','public.agent_begin_run(text,text,integer,text)','execute') x")).x === false, "anon cannot execute agent_begin_run");
ok((await one("select has_function_privilege('service_role','public.agent_begin_run(text,text,integer,text)','execute') x")).x, "service_role can");
ok((await one("select count(*)::int n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'agent\\_%' and c.relkind='r' and not c.relrowsecurity")).n === 0, "RLS on every agent_* table");
ok((await one("select count(*)::int n from cron.job where jobname='agent-platform-tick' and schedule='* * * * *'")).n === 1, "pg_cron tick scheduled every minute");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
