// FDY-376 · AOA-00 — thin PostgREST client for the agent platform RPCs.
// Server-only: uses the service role. Every write goes through a named
// SECURITY DEFINER RPC (S8-B); anon/authenticated cannot reach any of it.

import type { CacheDuration, UsageCounts } from "./usage.ts";

export type Svc = { base: string; headers: Record<string, string> };
export type Fetch = typeof fetch;

export function platformSvc(env: Record<string, string | undefined> = process.env): Svc | null {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  const url = env.SUPABASE_URL || "https://ycadmmngkdhvpcsrcuaq.supabase.co";
  return {
    base: `${url}/rest/v1`,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  };
}

export type InboxEvent = {
  id: number; event_type: string; normalized_key: string; payload: Record<string, unknown>;
  source: string; attempts: number; duplicate_count: number; created_at: string;
};

export type BeginResult =
  | { ok: true; run_id: string; mode: "shadow" | "live"; autonomy_level: string; spec_version: string;
      budget_usd_month: number; spend_usd: number; events: InboxEvent[]; lease_expires_at: string }
  | { ok: false; reason: string; [k: string]: unknown };

export type Route = {
  agent_key: string; step: string; deterministic: boolean; model: string | null; effort: string | null;
  batch: boolean; cache_duration: CacheDuration; next_rung_model: string | null; next_rung_effort: string | null;
  max_escalations: number;
};

export type Outcome =
  | { kind: "silent" }
  | { kind: "message"; message: string; subject?: string }
  | { kind: "ask_myke"; question: string; reversible?: boolean; defaultAnswer?: string; deadline?: string;
      options?: unknown[]; context?: Record<string, unknown>; questionKind?: "approval" | "general" | "fable_use"; step?: string };

export class PlatformError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) { super(message); this.status = status; }
}

export class PlatformClient {
  private readonly svc: Svc;
  private readonly fetchImpl: Fetch;
  constructor(svc: Svc, fetchImpl: Fetch = fetch) { this.svc = svc; this.fetchImpl = fetchImpl; }

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const res = await this.fetchImpl(`${this.svc.base}/rpc/${fn}`, {
      method: "POST", headers: this.svc.headers, body: JSON.stringify(args),
    });
    const text = await res.text();
    if (!res.ok) {
      // PostgREST error bodies carry {code,message,hint}; never echo `details` (it can hold row data).
      let msg = text.slice(0, 300);
      try { const j = JSON.parse(text); msg = `${j.code ?? ""} ${j.message ?? ""}`.trim(); } catch { /* keep raw */ }
      throw new PlatformError(`agent rpc ${fn} ${res.status}: ${msg}`, res.status);
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  enqueue(agent: string, eventType: string, normalizedKey: string, payload: Record<string, unknown> = {}, source = "unknown") {
    return this.rpc<number>("agent_enqueue", { p_agent: agent, p_event_type: eventType, p_normalized_key: normalizedKey, p_payload: payload, p_source: source });
  }
  beginRun(agent: string, holder: string, maxEvents = 25) {
    return this.rpc<BeginResult>("agent_begin_run", { p_agent: agent, p_holder: holder, p_max_events: maxEvents });
  }
  heartbeat(runId: string) {
    return this.rpc<{ ok: boolean; reason?: string }>("agent_heartbeat", { p_run: runId });
  }
  authorizeModel(runId: string, step: string, model: string) {
    return this.rpc<{ ok: boolean; reason?: string }>("agent_authorize_model", { p_run: runId, p_step: step, p_model: model });
  }
  recordCall(runId: string, step: string, model: string, c: UsageCounts, meta: {
    batch?: boolean; effort?: string | null; cacheDuration?: CacheDuration | null; escalatedFromModel?: string | null;
    escalatedFromEffort?: string | null; escalationReason?: string | null; deterministic?: boolean; requestId?: string | null; apiKeyRef?: string | null;
  } = {}) {
    return this.rpc<{ call_id: number; cost_usd: number | null; priced: boolean; month_spend_usd: number; budget_state: "ok" | "warned" | "paused" }>(
      "agent_record_call", {
        p_run: runId, p_step: step, p_model: model,
        p_input: c.input, p_cw5: c.cacheWrite5m, p_cw1h: c.cacheWrite1h, p_cr: c.cacheRead, p_output: c.output,
        p_batch: meta.batch ?? false, p_effort: meta.effort ?? null, p_cache_duration: meta.cacheDuration ?? null,
        p_escalated_from_model: meta.escalatedFromModel ?? null, p_escalated_from_effort: meta.escalatedFromEffort ?? null,
        p_escalation_reason: meta.escalationReason ?? null, p_deterministic: meta.deterministic ?? false,
        p_request_id: meta.requestId ?? null, p_api_key_ref: meta.apiKeyRef ?? null,
      });
  }
  endRun(runId: string, status: "succeeded" | "failed", outcome: Outcome | null, extra: {
    actions?: unknown[]; outcomeUnits?: number; failedEventIds?: number[]; error?: string;
  } = {}) {
    const q = outcome?.kind === "ask_myke" ? {
      question: outcome.question, reversible: outcome.reversible ?? false, default_answer: outcome.defaultAnswer,
      deadline: outcome.deadline, options: outcome.options, context: outcome.context, kind: outcome.questionKind, step: outcome.step,
    } : null;
    return this.rpc<{ ok: boolean; reason?: string; question_id?: number; outbox_id?: number; events_requeued?: number; shadow?: boolean }>(
      "agent_end_run", {
        p_run: runId, p_status: status, p_outcome: status === "succeeded" ? outcome?.kind ?? null : null,
        p_message: outcome?.kind === "message" ? outcome.message : null,
        p_message_subject: outcome?.kind === "message" ? outcome.subject ?? null : null,
        p_question: q, p_actions: extra.actions ?? [], p_outcome_units: extra.outcomeUnits ?? 0,
        p_failed_event_ids: extra.failedEventIds ?? [], p_error: extra.error ?? null,
      });
  }
  setTimer(agent: string, kind: "followup" | "schedule", name: string, dueAt: string, opts: {
    every?: string; eventType?: string; payload?: Record<string, unknown>; runId?: string;
  } = {}) {
    return this.rpc<number>("agent_set_timer", {
      p_agent: agent, p_kind: kind, p_name: name, p_due_at: dueAt, p_every: opts.every ?? null,
      p_event_type: opts.eventType ?? "timer", p_payload: opts.payload ?? {}, p_run: opts.runId ?? null,
    });
  }
  memoryWrite(agent: string, path: string, content: string, recordRefs: unknown[] = [], expectedVersion?: number, runId?: string) {
    return this.rpc<number>("agent_memory_write", {
      p_agent: agent, p_path: path, p_content: content, p_record_refs: recordRefs,
      p_expected_version: expectedVersion ?? null, p_run: runId ?? null,
    });
  }
  async memoryRead(agent: string, path: string): Promise<{ content: string; version: number; record_refs: unknown[] } | null> {
    const res = await this.fetchImpl(
      `${this.svc.base}/agent_memory?agent_key=eq.${encodeURIComponent(agent)}&path=eq.${encodeURIComponent(path)}&select=content,version,record_refs`,
      { headers: this.svc.headers });
    if (!res.ok) throw new PlatformError(`agent_memory read ${res.status}`, res.status);
    const rows = (await res.json()) as { content: string; version: number; record_refs: unknown[] }[];
    return rows[0] ?? null;
  }
  async route(agent: string, step: string): Promise<Route | null> {
    const res = await this.fetchImpl(
      `${this.svc.base}/v_agent_model_routing_current?agent_key=eq.${encodeURIComponent(agent)}&step=eq.${encodeURIComponent(step)}`,
      { headers: this.svc.headers });
    if (!res.ok) throw new PlatformError(`routing read ${res.status}`, res.status);
    const rows = (await res.json()) as Route[];
    return rows[0] ?? null;
  }
  dueAgents() {
    return this.rpc<{ agent_key: string; pending: number }[]>("agent_due_agents", {});
  }
  tick() {
    return this.rpc<Record<string, number>>("agent_platform_tick", {});
  }
}
