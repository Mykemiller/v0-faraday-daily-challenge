// FDY-376 · AOA-00 — worker SDK tests. Run: npm run test:agent-platform
// No network, no DB: the platform client is faked. The SQL side is covered by
// scripts/aoa00/pglite-harness.mjs (92 checks against the real migration).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { usageCounts, promptTokens } from "./usage.ts";
import { runAgentOnce, ModelNotAllowedError, type AgentHandler } from "./runner.ts";
import { PlatformClient } from "./client.ts";
import { AGENT_HANDLERS } from "./handlers.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

test("usageCounts prefers the per-TTL cache breakdown", () => {
  const c = usageCounts({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 7, cache_creation_input_tokens: 99,
    cache_creation: { ephemeral_5m_input_tokens: 3, ephemeral_1h_input_tokens: 4 } });
  assert.deepEqual(c, { input: 10, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 7, output: 5 });
  assert.equal(promptTokens(c), 24);
});

test("usageCounts attributes a flat cache write to the routed TTL", () => {
  assert.equal(usageCounts({ cache_creation_input_tokens: 50 }, "1h").cacheWrite1h, 50);
  assert.equal(usageCounts({ cache_creation_input_tokens: 50 }, "1h").cacheWrite5m, 0);
  assert.equal(usageCounts({ cache_creation_input_tokens: 50 }, "5m").cacheWrite5m, 50);
});

test("usageCounts tolerates missing, null and junk values", () => {
  assert.deepEqual(usageCounts(null), { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 });
  assert.deepEqual(usageCounts({ input_tokens: -3, output_tokens: Number.NaN, cache_read_input_tokens: 2.9 } as never),
    { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 2, output: 0 });
});

type Call = { fn: string; args: unknown[] };
function fakeClient(over: Partial<Record<string, (...a: unknown[]) => unknown>> = {}) {
  const calls: Call[] = [];
  const rec = (fn: string, dflt: (...a: unknown[]) => unknown) => async (...args: unknown[]) => {
    calls.push({ fn, args });
    return (over[fn] ?? dflt)(...args);
  };
  const route = { agent_key: "a", step: "triage", deterministic: false, model: "claude-haiku-5-5", effort: "low", batch: false,
    cache_duration: "5m", next_rung_model: "claude-sonnet-5-5", next_rung_effort: "medium", max_escalations: 2 };
  const client = {
    beginRun: rec("beginRun", () => ({ ok: true, run_id: "run-1", mode: "shadow", autonomy_level: "L0", spec_version: "v1.0",
      budget_usd_month: 50, spend_usd: 0, lease_expires_at: "", events: [{ id: 1, event_type: "e", normalized_key: "k", payload: {}, source: "t", attempts: 0, duplicate_count: 0, created_at: "" }] })),
    heartbeat: rec("heartbeat", () => ({ ok: true })),
    authorizeModel: rec("authorizeModel", () => ({ ok: true })),
    recordCall: rec("recordCall", () => ({ call_id: 1, cost_usd: 0.01, priced: true, month_spend_usd: 1, budget_state: "ok" })),
    endRun: rec("endRun", () => ({ ok: true })),
    route: rec("route", () => route),
    memoryRead: rec("memoryRead", () => null),
    memoryWrite: rec("memoryWrite", () => 1),
    setTimer: rec("setTimer", () => 1),
  };
  return { client, calls, route };
}

test("a disabled/no-work agent does not run", async () => {
  const { client, calls } = fakeClient({ beginRun: () => ({ ok: false, reason: "agent_disabled" }) });
  const r = await runAgentOnce(client as never, "a", async () => ({ outcome: { kind: "silent" } }), { holder: "h" });
  assert.deepEqual(r, { ran: false, reason: "agent_disabled" });
  assert.equal(calls.filter((c) => c.fn === "endRun").length, 0);
});

test("callModel routes from data, authorizes, invokes and logs the five counts", async () => {
  const { client, calls } = fakeClient();
  const handler: AgentHandler = async (ctx) => {
    const { value, route } = await ctx.callModel("triage", async (r) => {
      assert.equal(r.model, "claude-haiku-5-5"); assert.equal(r.effort, "low");
      return { value: "ok", usage: { input_tokens: 100, output_tokens: 20, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 30 } }, requestId: "req_1" };
    });
    assert.equal(value, "ok"); assert.equal(route.model, "claude-haiku-5-5");
    return { outcome: { kind: "message", message: "done" }, outcomeUnits: 1 };
  };
  const r = await runAgentOnce(client as never, "a", handler, { holder: "h" });
  assert.equal(r.ran && r.status, "succeeded");
  const rc = calls.find((c) => c.fn === "recordCall")!;
  assert.deepEqual(rc.args.slice(0, 4), ["run-1", "triage", "claude-haiku-5-5", { input: 100, cacheWrite5m: 0, cacheWrite1h: 30, cacheRead: 0, output: 20 }]);
  assert.equal((rc.args[4] as { requestId: string }).requestId, "req_1");
  const end = calls.find((c) => c.fn === "endRun")!;
  assert.equal(end.args[1], "succeeded");
  assert.deepEqual(end.args[2], { kind: "message", message: "done" });
});

test("escalation moves one rung and records from-model and reason", async () => {
  const { client, calls } = fakeClient();
  const handler: AgentHandler = async (ctx) => {
    const first = await ctx.callModel("triage", async () => ({ value: 1, usage: {} }));
    const second = await ctx.callModel("triage", async (r) => ({ value: r.model, usage: {} }), { escalate: { reason: "low_confidence", from: first.route } });
    assert.equal(second.value, "claude-sonnet-5-5");
    return { outcome: { kind: "silent" } };
  };
  await runAgentOnce(client as never, "a", handler, { holder: "h" });
  const meta = calls.filter((c) => c.fn === "recordCall")[1].args[4] as Record<string, unknown>;
  assert.equal(meta.escalatedFromModel, "claude-haiku-5-5");
  assert.equal(meta.escalatedFromEffort, "low");
  assert.equal(meta.escalationReason, "low_confidence");
});

test("a refused model (Fable without approval) fails the run and requeues events", async () => {
  const { client, calls } = fakeClient({ authorizeModel: () => ({ ok: false, reason: "fable_requires_approval" }) });
  const r = await runAgentOnce(client as never, "a", async (ctx) => {
    await ctx.callModel("deep", async () => ({ value: 1, usage: {} }));
    return { outcome: { kind: "silent" } };
  }, { holder: "h" });
  assert.equal(r.ran && r.status, "failed");
  assert.equal(calls.filter((c) => c.fn === "recordCall").length, 0, "no call made, nothing billed");
  assert.equal(calls.find((c) => c.fn === "endRun")!.args[1], "failed");
  assert.ok(ModelNotAllowedError);
});

test("a thrown handler ends the run failed, never leaves it running", async () => {
  const { client, calls } = fakeClient();
  const r = await runAgentOnce(client as never, "a", async () => { throw new Error("boom"); }, { holder: "h" });
  assert.equal(r.ran && r.status, "failed");
  assert.match(String((calls.find((c) => c.fn === "endRun")!.args[3] as { error: string }).error), /boom/);
});

test("budget pause mid-run stops the next model call", async () => {
  const { client } = fakeClient({ recordCall: () => ({ call_id: 1, cost_usd: 5, priced: true, month_spend_usd: 50, budget_state: "paused" }) });
  let second = false;
  const r = await runAgentOnce(client as never, "a", async (ctx) => {
    await ctx.callModel("triage", async () => ({ value: 1, usage: {} }));
    assert.equal(ctx.shouldStop(), true);
    await ctx.callModel("triage", async () => { second = true; return { value: 2, usage: {} }; });
    return { outcome: { kind: "silent" } };
  }, { holder: "h" });
  assert.equal(second, false);
  assert.equal(r.ran && r.status, "stopped");
});

test("kill switch seen at heartbeat stops the handler at its next safe point", async () => {
  const { client } = fakeClient({ heartbeat: () => ({ ok: false, reason: "agent_disabled" }) });
  const r = await runAgentOnce(client as never, "a", async (ctx) => {
    await new Promise((res) => setTimeout(res, 30));
    assert.equal(ctx.shouldStop(), true);
    return { outcome: { kind: "silent" } };
  }, { holder: "h", heartbeatMs: 5 });
  assert.equal(r.ran && r.status, "succeeded");
});

test("ask_myke is passed through as a question payload", async () => {
  const fetched: { url: string; body: Record<string, unknown> }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    fetched.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;
  const c = new PlatformClient({ base: "https://x/rest/v1", headers: {} }, fakeFetch);
  await c.endRun("run-1", "succeeded", { kind: "ask_myke", question: "Publish?", reversible: true, defaultAnswer: "no" });
  assert.equal(fetched[0].url, "https://x/rest/v1/rpc/agent_end_run");
  assert.equal(fetched[0].body.p_outcome, "ask_myke");
  assert.deepEqual((fetched[0].body.p_question as Record<string, unknown>).default_answer, "no");
  assert.equal(fetched[0].body.p_message, null);
});

test("PlatformClient errors never echo PostgREST `details` (row data)", async () => {
  const fakeFetch = (async () => new Response(JSON.stringify({ code: "P0001", message: "agent leak scan", details: "Failing row contains (sk-ant-secret)" }), { status: 400 })) as typeof fetch;
  const c = new PlatformClient({ base: "https://x/rest/v1", headers: {} }, fakeFetch);
  await assert.rejects(c.enqueue("a", "e", "k"), (e: Error) => /P0001 agent leak scan/.test(e.message) && !/sk-ant/.test(e.message));
});

test("no model name is hardcoded in the platform worker or handlers (P13-B)", () => {
  for (const f of ["runner.ts", "handlers.ts", "client.ts", "agents/signal-pipeline.ts", "../../app/api/cron/agent-worker/route.ts"]) {
    const src = fs.readFileSync(path.join(HERE, f), "utf8");
    assert.doesNotMatch(src, /claude-(opus|sonnet|haiku|fable|mythos)-\d/, `${f} hardcodes a model id`);
  }
  assert.deepEqual(Object.keys(AGENT_HANDLERS), ["signal-pipeline"], "registered handlers");
});

test("agent worker route fails closed without CRON_SECRET", () => {
  const src = fs.readFileSync(path.join(HERE, "../../app/api/cron/agent-worker/route.ts"), "utf8")
    .split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.match(src, /if \(!secret\)\s*return Response\.json\([^)]*status: 503/);
  assert.doesNotMatch(src, /if \(secret && /, "must not use the fail-open guard");
});
