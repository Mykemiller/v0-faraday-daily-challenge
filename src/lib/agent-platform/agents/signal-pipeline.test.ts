// FDY-377 · AOA-01 — Signal Pipeline handler tests (no network, no DB, no model).
// Run: npm run test:agent-platform
import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyProbe, parseClassification, recheckTimerName, formatAnomalies, supportsServerFallback,
  makeSignalPipelineHandler, type SignalPipelineDeps, type Sweep,
} from "./signal-pipeline.ts";
import { runAgentOnce } from "../runner.ts";

test("classifyProbe settles the common failures in code", () => {
  assert.equal(classifyProbe({ status: 404 }), "dead_url");
  assert.equal(classifyProbe({ status: 410 }), "dead_url");
  assert.equal(classifyProbe({ status: 403 }), "auth_or_blocked");
  assert.equal(classifyProbe({ status: 429 }), "rate_limited");
  assert.equal(classifyProbe({ status: 503 }), "upstream_error");
  assert.equal(classifyProbe({ error: "timeout" }), "timeout");
  assert.equal(classifyProbe({ error: "network" }), "network");
  assert.equal(classifyProbe({ status: 200, snippet: '<?xml version="1.0"?><rss version="2.0">' }, "rss"), "recovered");
  assert.equal(classifyProbe({ status: 200, contentType: "text/html", snippet: "<!DOCTYPE html><html>" }, "rss"), "schema_change");
  assert.equal(classifyProbe({ status: 200, contentType: "application/json" }, "json_api"), "recovered");
  assert.equal(classifyProbe({ status: 200, contentType: "text/plain", snippet: "hello" }, "rss"), "ambiguous");
  assert.equal(classifyProbe({ status: 302 }), "ambiguous");
});

test("parseClassification is strict about categories and confidence", () => {
  assert.deepEqual(parseClassification('Sure: {"category":"dead_url","confidence":"high","reason":"404 page"}'),
    { category: "dead_url", confident: true, reason: "404 page" });
  assert.equal(parseClassification('{"category":"aliens","confidence":"high"}').category, "unknown");
  assert.equal(parseClassification('{"category":"aliens","confidence":"high"}').confident, false);
  assert.equal(parseClassification("not json").confident, false);
  assert.equal(parseClassification('{"category":"rate_limited","confidence":"low"}').confident, false);
});

test("recheckTimerName always fits the timer-name rule and is stable", () => {
  const n = recheckTimerName("gsearch:loc-Loudoun County, VA/data centers?q=x");
  assert.match(n, /^[a-z0-9_.:-]{1,80}$/);
  assert.equal(n, recheckTimerName("gsearch:loc-Loudoun County, VA/data centers?q=x"));
  assert.notEqual(n, recheckTimerName("gsearch:loc-Loudoun County, VA/data centers?q=y"));
});

test("formatAnomalies reads like a status line", () => {
  assert.equal(formatAnomalies({ fresh_pct: 41.2, anomalies: [{ kind: "freshness_drop", from: 47.5, to: 41.2 }, { kind: "new_errors", count: 3 }] }),
    "Sweep: 41.2% fresh. freshness fell 47.5% → 41.2%; 3 source(s) newly in error.");
});

test("server-side fallbacks only where the model supports them", () => {
  assert.equal(supportsServerFallback("claude-haiku-5-5"), false);
  assert.equal(supportsServerFallback("claude-sonnet-5-5"), true);
});

// ── handler, driven through the real runner with a fake platform client ──

const sweep = (over: Partial<Sweep> = {}): Sweep => ({ fresh_pct: 47.5, healthy: 4682, with_cadence: 9853, errored: 222, due_now: 7036,
  subdomains_below_floor: 20, poller_processed_24h: 1721, anomalies: [], top_stale: [], ...over });

function harness(events: { id: number; event_type: string; normalized_key: string; payload: Record<string, unknown> }[], deps: Partial<SignalPipelineDeps> = {}) {
  const calls: { fn: string; args: unknown[] }[] = [];
  const routes: Record<string, unknown> = {
    classify_failure: { agent_key: "signal-pipeline", step: "classify_failure", deterministic: false, model: "m-small", effort: "medium", batch: false, cache_duration: "5m", next_rung_model: "m-mid", next_rung_effort: "medium", max_escalations: 2 },
    coverage_report: { agent_key: "signal-pipeline", step: "coverage_report", deterministic: false, model: "m-mid", effort: "medium", batch: false, cache_duration: "5m", next_rung_model: null, next_rung_effort: null, max_escalations: 2 },
  };
  let memVersion = 0; let memContent = "";
  const rec = (fn: string, f: (...a: unknown[]) => unknown) => async (...args: unknown[]) => { calls.push({ fn, args }); return f(...args); };
  const client = {
    beginRun: rec("beginRun", () => ({ ok: true, run_id: "run-1", mode: "shadow", autonomy_level: "L0", spec_version: "v1.0", budget_usd_month: 50, spend_usd: 0, lease_expires_at: "",
      events: events.map((e) => ({ ...e, source: "t", attempts: 0, duplicate_count: 0, created_at: "" })) })),
    heartbeat: rec("heartbeat", () => ({ ok: true })),
    authorizeModel: rec("authorizeModel", () => ({ ok: true })),
    recordCall: rec("recordCall", () => ({ call_id: 1, cost_usd: 0.001, priced: true, month_spend_usd: 0.01, budget_state: "ok" })),
    endRun: rec("endRun", () => ({ ok: true })),
    route: rec("route", (_a: unknown, step: unknown) => routes[String(step)] ?? null),
    memoryRead: rec("memoryRead", () => (memVersion ? { content: memContent, version: memVersion, record_refs: [] } : null)),
    memoryWrite: rec("memoryWrite", (_a: unknown, _p: unknown, c: unknown) => { memContent = String(c); return ++memVersion; }),
    setTimer: rec("setTimer", () => 1),
  };
  const claudeCalls: { model: string; user: string }[] = [];
  const full: SignalPipelineDeps = {
    sweep: async () => sweep(),
    coverageInputs: async () => ({ sweep: sweep(), belowFloor: [{ subdomain_code: "D17.3", display_name: "X", healthy_feeds: 0 }] }),
    probe: async () => ({ status: 404 }),
    claude: async (r) => { claudeCalls.push({ model: r.model, user: r.user }); return { text: '{"category":"dead_url","confidence":"high","reason":"r"}', usage: { input_tokens: 100, output_tokens: 20 }, requestId: "msg_1" }; },
    now: () => new Date("2026-12-01T21:00:00Z"),
    ...deps,
  };
  const run = () => runAgentOnce(client as never, "signal-pipeline", makeSignalPipelineHandler(() => full), { holder: "t" });
  return { run, calls, claudeCalls, mem: () => memContent };
}

test("a quiet sweep is silent and costs no model call", async () => {
  const h = harness([{ id: 1, event_type: "sweep", normalized_key: "timer:freshness-sweep:1", payload: {} },
                     { id: 2, event_type: "sweep", normalized_key: "timer:freshness-sweep:2", payload: {} }]);
  const r = await h.run();
  assert.equal(r.ran && r.outcome, "silent");
  assert.equal(h.claudeCalls.length, 0);
  const rc = h.calls.filter((c) => c.fn === "recordCall");
  assert.equal(rc.length, 1, "two queued ticks → one sweep, logged as one deterministic call");
  assert.equal((rc[0].args[4] as { deterministic: boolean }).deterministic, true);
});

test("a sweep with anomalies reports them", async () => {
  const h = harness([{ id: 1, event_type: "sweep", normalized_key: "k", payload: {} }],
    { sweep: async () => sweep({ fresh_pct: 40, anomalies: [{ kind: "new_errors", count: 2 }] }) });
  await h.run();
  const end = h.calls.find((c) => c.fn === "endRun")!;
  assert.deepEqual((end.args[2] as { kind: string }).kind, "message");
  assert.match((end.args[2] as { message: string }).message, /2 source\(s\) newly in error/);
});

test("a parked source classified by the probe alone: no model, follow-up in 7 days, memory logged", async () => {
  const h = harness([{ id: 1, event_type: "source.failed", normalized_key: "src:a",
    payload: { status: "error", consecutive_failures: 5, feed_url: "https://x/feed", access_method: "rss" } }]);
  const r = await h.run();
  assert.equal(r.ran && r.outcome, "silent");
  assert.equal(h.claudeCalls.length, 0);
  const t = h.calls.find((c) => c.fn === "setTimer")!;
  assert.equal(t.args[1], "followup");
  assert.match(String(t.args[2]), /^recheck:/);
  assert.equal(t.args[3], "2026-12-08T21:00:00.000Z");
  assert.match(h.mem(), /src:a: dead_url — HTTP 404/);
});

test("an ambiguous probe goes to the routed model, and low confidence escalates one rung", async () => {
  let n = 0;
  const h = harness([{ id: 1, event_type: "source.failed", normalized_key: "src:b", payload: { status: "active", consecutive_failures: 3, feed_url: "https://x", access_method: "rss" } }], {
    probe: async () => ({ status: 200, contentType: "text/plain", snippet: "?" }),
    claude: async (r) => { n++; return { text: n === 1 ? '{"category":"unknown","confidence":"low"}' : '{"category":"schema_change","confidence":"high","reason":"plain text"}', usage: {}, requestId: null }; },
  });
  await h.run();
  const rc = h.calls.filter((c) => c.fn === "recordCall");
  assert.deepEqual(rc.map((c) => c.args[2]), ["m-small", "m-mid"], "routed model, then next rung");
  assert.equal((rc[1].args[4] as { escalationReason: string }).escalationReason, "low_confidence");
  assert.match(h.mem(), /src:b: schema_change/);
  assert.equal(h.calls.filter((c) => c.fn === "setTimer").length, 0, "not parked → no recheck timer");
});

test("a recheck that finds the feed healthy counts one repaired source", async () => {
  const h = harness([{ id: 1, event_type: "timer", normalized_key: "timer:recheck:x", payload: { timer_name: "recheck:x:1", source_key: "src:c", feed_url: "https://x", access_method: "rss" } }],
    { probe: async () => ({ status: 200, snippet: "<rss version='2.0'>" }) });
  await h.run();
  const end = h.calls.find((c) => c.fn === "endRun")!;
  assert.equal((end.args[3] as { outcomeUnits: number }).outcomeUnits, 1);
  assert.match((end.args[2] as { message: string }).message, /Recovered on recheck: src:c/);
});

test("the daily coverage report is written by the routed model from sweep data only", async () => {
  const h = harness([{ id: 1, event_type: "coverage_report", normalized_key: "k", payload: {} }],
    { claude: async (r) => { assert.match(r.user, /D17\.3/); return { text: "Freshness is 47.5% against 80%.", usage: { input_tokens: 900, output_tokens: 150 }, requestId: "msg_2" }; } });
  await h.run();
  const end = h.calls.find((c) => c.fn === "endRun")!;
  assert.equal((end.args[2] as { message: string }).message, "Freshness is 47.5% against 80%.");
  assert.equal(h.calls.find((c) => c.fn === "recordCall")!.args[2], "m-mid");
});

test("one bad event is requeued; the rest of the batch still completes", async () => {
  const h = harness([{ id: 1, event_type: "source.failed", normalized_key: "a", payload: { status: "error", feed_url: "https://x", access_method: "rss" } },
                     { id: 2, event_type: "sweep", normalized_key: "s", payload: {} }],
    { probe: async () => { throw new Error("boom"); } });
  const r = await h.run();
  assert.equal(r.ran && r.status, "succeeded");
  const end = h.calls.find((c) => c.fn === "endRun")!;
  assert.deepEqual((end.args[3] as { failedEventIds: number[] }).failedEventIds, [1]);
});
