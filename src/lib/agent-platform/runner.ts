// FDY-376 · AOA-00 — run one agent once: lease → handler → one of three endings.
//
// The platform owns the lifecycle, routing, authorization, usage logging and the
// kill switch. The agent owns its handler and HOW it calls Claude: `callModel`
// resolves the step's route from agent_model_routing (P13-B — no model name in
// agent code), gates Fable on an approved question, hands the route to the
// agent's `invoke`, and logs the response's usage (FDY-376 §1). Escalation moves
// one rung (P14-B); the DB enforces the cap of 2 per step per run.

import type { BeginResult, InboxEvent, Outcome, PlatformClient, Route } from "./client.ts";
import { usageCounts, type UsageLike } from "./usage.ts";

export type InvokeResult<T> = { value: T; usage: UsageLike | null | undefined; requestId?: string | null; batch?: boolean };
export type Invoke<T> = (route: { model: string; effort: string | null; cacheDuration: Route["cache_duration"]; batch: boolean }) => Promise<InvokeResult<T>>;

export type RunContext = {
  agentKey: string;
  runId: string;
  mode: "shadow" | "live";
  autonomyLevel: string;
  events: InboxEvent[];
  /** Call a model for `step`. `escalate` re-runs one rung up and records why. */
  callModel<T>(step: string, invoke: Invoke<T>, opts?: { escalate?: { reason: string; from: Route } }): Promise<{ value: T; route: Route }>;
  /** Record a step handled by code, not a model (rule 1: code before models) — $0, counted. */
  recordDeterministic(step: string): Promise<void>;
  /** True when the kill switch or a lost lease means the handler should stop at its next safe point. */
  shouldStop(): boolean;
  readMemory(path: string): ReturnType<PlatformClient["memoryRead"]>;
  writeMemory(path: string, content: string, recordRefs?: unknown[], expectedVersion?: number): Promise<number>;
  setFollowUp(name: string, dueAt: string, payload?: Record<string, unknown>): Promise<number>;
  action(a: Record<string, unknown>): void;
};

export type HandlerResult = { outcome: Outcome; outcomeUnits?: number; failedEventIds?: number[]; error?: string };
export type AgentHandler = (ctx: RunContext) => Promise<HandlerResult>;

export type RunReport =
  | { ran: false; reason: string }
  | { ran: true; runId: string; status: "succeeded" | "failed" | "stopped"; outcome?: Outcome["kind"]; events: number; error?: string };

type Client = Pick<PlatformClient, "beginRun" | "heartbeat" | "authorizeModel" | "recordCall" | "endRun" | "route" | "memoryRead" | "memoryWrite" | "setTimer">;

export class ModelNotAllowedError extends Error {}
export class StoppedError extends Error {}

export async function runAgentOnce(client: Client, agentKey: string, handler: AgentHandler, opts: {
  holder: string; maxEvents?: number; heartbeatMs?: number;
} ): Promise<RunReport> {
  const begun: BeginResult = await client.beginRun(agentKey, opts.holder, opts.maxEvents ?? 25);
  if (!begun.ok) return { ran: false, reason: begun.reason };

  const runId = begun.run_id;
  const actions: Record<string, unknown>[] = [];
  let stop = false;
  const hb = setInterval(async () => {
    try { const h = await client.heartbeat(runId); if (!h.ok) stop = true; } catch { /* next beat retries; the lease is 15 min */ }
  }, opts.heartbeatMs ?? 4 * 60_000);

  const routeFor = async (step: string): Promise<Route> => {
    const r = await client.route(agentKey, step);
    if (!r) throw new Error(`no agent_model_routing row for ${agentKey}/${step}`);
    return r;
  };

  const ctx: RunContext = {
    agentKey, runId, mode: begun.mode, autonomyLevel: begun.autonomy_level, events: begun.events,
    async callModel(step, invoke, o) {
      if (stop) throw new StoppedError("kill switch or lost lease");
      const base = o?.escalate?.from ?? (await routeFor(step));
      if (base.deterministic) throw new Error(`step ${step} is routed to code (deterministic), not a model`);
      const model = o?.escalate ? (base.next_rung_model ?? base.model!) : base.model!;
      const effort = o?.escalate ? (base.next_rung_effort ?? base.effort) : base.effort;
      if (o?.escalate && model === base.model && effort === base.effort) throw new Error(`step ${step} has no next rung to escalate to`);
      const auth = await client.authorizeModel(runId, step, model);
      if (!auth.ok) throw new ModelNotAllowedError(`${model} not allowed for ${step}: ${auth.reason}`);
      const res = await invoke({ model, effort, cacheDuration: base.cache_duration, batch: base.batch });
      const logged = await client.recordCall(runId, step, model, usageCounts(res.usage, base.cache_duration), {
        batch: res.batch ?? base.batch, effort, cacheDuration: base.cache_duration, requestId: res.requestId ?? null,
        escalatedFromModel: o?.escalate && model !== base.model ? base.model : null,
        escalatedFromEffort: o?.escalate && effort !== base.effort ? base.effort : null,
        escalationReason: o?.escalate?.reason ?? null,
      });
      if (logged.budget_state === "paused") stop = true;
      return { value: res.value, route: { ...base, model, effort } };
    },
    async recordDeterministic(step) {
      await client.recordCall(runId, step, "code", { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }, { deterministic: true });
    },
    shouldStop: () => stop,
    readMemory: (path) => client.memoryRead(agentKey, path),
    writeMemory: (path, content, refs, v) => client.memoryWrite(agentKey, path, content, refs ?? [], v, runId),
    setFollowUp: (name, dueAt, payload) => client.setTimer(agentKey, "followup", name, dueAt, { payload, runId }),
    action: (a) => { actions.push(a); },
  };

  try {
    const result = await handler(ctx);
    const end = await client.endRun(runId, "succeeded", result.outcome, {
      actions, outcomeUnits: result.outcomeUnits, failedEventIds: result.failedEventIds, error: result.error,
    });
    if (!end.ok) return { ran: true, runId, status: "stopped", events: begun.events.length, error: end.reason };
    return { ran: true, runId, status: "succeeded", outcome: result.outcome.kind, events: begun.events.length };
  } catch (err) {
    const msg = String((err as Error)?.message ?? err).slice(0, 1000);
    try { await client.endRun(runId, "failed", null, { actions, error: msg }); } catch { /* the reaper returns the events if this fails */ }
    return { ran: true, runId, status: err instanceof StoppedError ? "stopped" : "failed", events: begun.events.length, error: msg };
  } finally {
    clearInterval(hb);
  }
}
