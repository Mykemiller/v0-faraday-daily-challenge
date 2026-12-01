// FDY-377 · AOA-01 · Signal Pipeline Agent (seat: Signal & Data Pipeline Engineer).
//
// What wakes it (all via the AOA-00 inbox):
//   sweep            hourly schedule → fn_signal_pipeline_sweep() (code, $0). Reports only anomalies.
//   source.failed    trigger on source_registry (3 strikes or status='error') → HTTP probe
//                    classifies most failures in code; Haiku only for what the probe leaves ambiguous.
//   timer recheck:*  7-day follow-up for each parked (status='error') source → re-probe.
//   coverage_report  daily schedule → Sonnet writes the top-10-by-impact digest (Q7).
//
// Autonomy: every action here is read + report. It never edits source_registry
// (FDY-377 Q3's retry/pause already happen inside source-poller v1.8's 5-strike
// ladder); writing to sources is a later, approved step. No model name lives in
// this file: steps resolve through agent_model_routing (P13-B).

import { StoppedError, type AgentHandler, type RunContext } from "../runner.ts";
import type { Route, Svc } from "../client.ts";
import type { UsageLike } from "../usage.ts";

// ───────────── pure parts (tested) ─────────────

export type Probe = { status?: number; contentType?: string; snippet?: string; error?: "timeout" | "network" | string };
export type FailureClass =
  | "dead_url" | "auth_or_blocked" | "rate_limited" | "upstream_error" | "timeout" | "network"
  | "schema_change" | "recovered" | "ambiguous";

const FEED_RE = /<(rss|feed|rdf:RDF)[\s>]/i;
const HTML_RE = /<(!doctype html|html)[\s>]/i;

/** Rule 1, code before models: the HTTP probe settles most failures. */
export function classifyProbe(p: Probe, accessMethod?: string | null): FailureClass {
  if (p.error === "timeout") return "timeout";
  if (p.error) return "network";
  const s = p.status ?? 0;
  if (s === 404 || s === 410) return "dead_url";
  if (s === 401 || s === 403) return "auth_or_blocked";
  if (s === 429) return "rate_limited";
  if (s >= 500) return "upstream_error";
  if (s >= 200 && s < 300) {
    const body = p.snippet ?? "";
    const ct = (p.contentType ?? "").toLowerCase();
    if (accessMethod === "rss") {
      if (FEED_RE.test(body) || ct.includes("xml")) return "recovered";
      if (HTML_RE.test(body) || ct.includes("html")) return "schema_change";
    }
    if (accessMethod === "json_api" && ct.includes("json")) return "recovered";
  }
  return "ambiguous";
}

const MODEL_CLASSES = ["dead_url", "auth_or_blocked", "rate_limited", "upstream_error", "schema_change", "recovered", "unknown"] as const;

export function parseClassification(text: string): { category: string; confident: boolean; reason: string } {
  const m = text.match(/\{[\s\S]*\}/);
  try {
    const j = JSON.parse(m ? m[0] : text) as { category?: string; confidence?: string; reason?: string };
    const cat = MODEL_CLASSES.includes(j.category as never) ? String(j.category) : "unknown";
    return { category: cat, confident: j.confidence === "high" && cat !== "unknown", reason: String(j.reason ?? "").slice(0, 200) };
  } catch {
    return { category: "unknown", confident: false, reason: "unparseable model output" };
  }
}

/** Timer names must match ^[a-z0-9_.:-]{1,80}$; source keys may not. */
export function recheckTimerName(sourceKey: string): string {
  let h = 0;
  for (const ch of sourceKey) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  const slug = sourceKey.toLowerCase().replace(/[^a-z0-9_.:-]+/g, "-").slice(0, 56);
  return `recheck:${slug}:${(h >>> 0).toString(36)}`;
}

export type Anomaly = { kind: string; [k: string]: unknown };
export function formatAnomalies(s: { fresh_pct?: number | null; anomalies?: Anomaly[] }): string {
  const parts = (s.anomalies ?? []).map((a) => {
    switch (a.kind) {
      case "freshness_drop": return `freshness fell ${a.from}% → ${a.to}%`;
      case "new_errors": return `${a.count} source(s) newly in error`;
      case "coverage_floor": return `subdomains below the 2-feed floor rose ${a.from} → ${a.to}`;
      case "poller_stalled": return `source-poller ran only ${a.runs_24h ?? 0} times in 24h`;
      default: return a.kind;
    }
  });
  return `Sweep: ${s.fresh_pct ?? "?"}% fresh. ${parts.join("; ")}.`;
}

// ───────────── dependencies (injected; production versions below) ─────────────

export type Sweep = {
  fresh_pct: number | null; healthy: number; with_cadence: number; errored: number; due_now: number;
  subdomains_below_floor: number; poller_processed_24h: number | null; anomalies: Anomaly[];
  top_stale?: unknown[]; swept_at?: string;
};
export type ClaudeCall = (req: { model: string; effort: string | null; system: string; user: string; maxTokens: number }) =>
  Promise<{ text: string; usage: UsageLike; requestId?: string | null }>;

export type SignalPipelineDeps = {
  sweep(runId: string): Promise<Sweep>;
  coverageInputs(): Promise<{ sweep: Sweep | null; belowFloor: { subdomain_code: string; display_name: string; healthy_feeds: number }[] }>;
  probe(url: string): Promise<Probe>;
  claude: ClaudeCall;
  now(): Date;
};

// ───────────── the handler ─────────────

const CLASSIFY_SYSTEM = `You classify why a news/data feed fetch is failing for a data-center intelligence pipeline.
Answer with JSON only: {"category": one of ${JSON.stringify(MODEL_CLASSES)}, "confidence": "high" | "low", "reason": "<one sentence>"}.
Use "unknown" with "low" when the evidence does not settle it.`;

const REPORT_SYSTEM = `You write the daily source-health digest for Faraday's Signal & Data Pipeline Engineer.
Plain prose, at most 180 words: one line on overall freshness against the 80% target, then the top stale sources by downstream impact (name each, say what is wrong in a few words), then the IDF subdomains below the 2-healthy-feed floor. No preamble, no sign-off. Use only the numbers given.`;

async function classifyWithModel(ctx: RunContext, deps: SignalPipelineDeps, evidence: string) {
  const call = (escalate?: { reason: string; from: Route }) =>
    ctx.callModel("classify_failure", async (r) => {
      const res = await deps.claude({ model: r.model, effort: r.effort, system: CLASSIFY_SYSTEM, user: evidence, maxTokens: 400 });
      return { value: parseClassification(res.text), usage: res.usage, requestId: res.requestId };
    }, escalate ? { escalate } : undefined);
  const first = await call();
  if (first.value.confident) return first.value;
  // P14-B: one rung up on low confidence (the DB caps escalations at 2 per step per run).
  const second = await call({ reason: "low_confidence", from: first.route });
  return second.value;
}

export function makeSignalPipelineHandler(getDeps: () => SignalPipelineDeps): AgentHandler {
  return async (ctx) => {
    const deps = getDeps();
    const lines: string[] = [];
    const failed: number[] = [];
    const memoryLines: string[] = [];
    let units = 0;
    let sweepDone = false;

    for (const ev of ctx.events) {
      if (ctx.shouldStop()) break;
      const p = (ev.payload ?? {}) as Record<string, unknown>;
      try {
        if (ev.event_type === "sweep") {
          if (sweepDone) continue;                // several queued ticks → one sweep
          sweepDone = true;
          await ctx.recordDeterministic("sweep");
          const s = await deps.sweep(ctx.runId);
          ctx.action({ type: "sweep", fresh_pct: s.fresh_pct, anomalies: s.anomalies.length });
          if (s.anomalies.length) lines.push(formatAnomalies(s));
        } else if (ev.event_type === "source.failed" || (ev.event_type === "timer" && String(p.timer_name ?? "").startsWith("recheck:"))) {
          const key = String(p.source_key ?? ev.normalized_key);
          const url = String(p.feed_url ?? "");
          const probe = url ? await deps.probe(url) : { error: "network" as const };
          let cls: string = classifyProbe(probe, p.access_method as string | null);
          let reason = `HTTP ${probe.status ?? probe.error}`;
          if (cls === "ambiguous") {
            const m = await classifyWithModel(ctx, deps, JSON.stringify({ source_key: key, access_method: p.access_method, cadence: p.cadence,
              consecutive_failures: p.consecutive_failures, status: p.status, last_ok_at: p.last_ok_at,
              probe: { status: probe.status, content_type: probe.contentType, error: probe.error, body_start: (probe.snippet ?? "").slice(0, 600) } }));
            cls = m.category; reason = m.reason;
          }
          const isRecheck = ev.event_type === "timer";
          ctx.action({ type: isRecheck ? "recheck" : "classify", source_key: key, class: cls });
          memoryLines.push(`- ${deps.now().toISOString()} ${key}: ${cls}${isRecheck ? " (7-day recheck)" : ""} — ${reason}`);
          if (cls === "recovered") {
            if (isRecheck) { units += 1; lines.push(`Recovered on recheck: ${key}.`); }
          } else if (p.status === "error" && !isRecheck) {
            // Parked source: look again in 7 days (FDY-377 "follow-ups").
            const due = new Date(deps.now().getTime() + 7 * 86_400_000).toISOString();
            await ctx.setFollowUp(recheckTimerName(key), due, { source_key: key, feed_url: url, access_method: p.access_method });
          }
        } else if (ev.event_type === "coverage_report") {
          const inputs = await deps.coverageInputs();
          if (!inputs.sweep) { lines.push("Daily digest skipped: no sweep recorded yet."); continue; }
          const { value } = await ctx.callModel("coverage_report", async (r) => {
            const res = await deps.claude({ model: r.model, effort: r.effort, system: REPORT_SYSTEM, maxTokens: 1200,
              user: JSON.stringify({ sweep: inputs.sweep, subdomains_below_floor: inputs.belowFloor.slice(0, 25) }) });
            return { value: res.text.trim(), usage: res.usage, requestId: res.requestId };
          });
          lines.push(value);
        }
        // question_answered and anything else: nothing to do in v1.0.
      } catch (err) {
        if (err instanceof StoppedError) throw err;
        failed.push(ev.id);
        ctx.action({ type: "event_failed", event_id: ev.id, error: String((err as Error)?.message ?? err).slice(0, 200) });
      }
    }

    if (memoryLines.length) {
      const cur = await ctx.readMemory("progress/failures.md");
      const kept = [...(cur?.content ?? "# Source failure log (newest last)\n").split("\n"), ...memoryLines].slice(-300).join("\n");
      await ctx.writeMemory("progress/failures.md", kept, [], cur?.version);
    }

    return {
      outcome: lines.length ? { kind: "message", subject: "Signal Pipeline", message: lines.join("\n\n") } : { kind: "silent" },
      outcomeUnits: units,
      failedEventIds: failed,
      error: failed.length ? `${failed.length} event(s) failed` : undefined,
    };
  };
}

// ───────────── production dependencies ─────────────

async function pg<T>(svc: Svc, pathAndQuery: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${svc.base}/${pathAndQuery}`, { ...init, headers: { ...svc.headers, ...(init?.headers ?? {}) } });
  if (!res.ok) throw new Error(`supabase ${pathAndQuery.split("?")[0]} ${res.status}`);
  return (await res.json()) as T;
}

export async function probeUrl(url: string, timeoutMs = 8000): Promise<Probe> {
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "FaradaySourceHealth/1.0 (+https://www.faraday-intelligence.ai)", accept: "*/*" } });
    const reader = res.body?.getReader();
    let snippet = "";
    if (reader) {
      const { value } = await reader.read();
      snippet = new TextDecoder().decode(value ?? new Uint8Array()).slice(0, 2048);
      await reader.cancel().catch(() => {});
    }
    return { status: res.status, contentType: res.headers.get("content-type") ?? "", snippet };
  } catch (e) {
    const name = (e as Error)?.name ?? "";
    return { error: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network" };
  }
}

/** Haiku has no server-side refusal fallback; the others get `fallbacks: "default"`. */
export function supportsServerFallback(model: string): boolean {
  return !/haiku/.test(model);
}

export function productionDeps(svc: Svc): SignalPipelineDeps {
  return {
    sweep: (runId) => pg<Sweep>(svc, "rpc/fn_signal_pipeline_sweep", { method: "POST", body: JSON.stringify({ p_run: runId }) }),
    async coverageInputs() {
      const [sweeps, belowFloor] = await Promise.all([
        pg<Sweep[]>(svc, "signal_pipeline_sweeps?select=*&order=swept_at.desc&limit=1"),
        pg<{ subdomain_code: string; display_name: string; healthy_feeds: number }[]>(svc,
          "v_idf_subdomain_feed_health?select=subdomain_code,display_name,healthy_feeds&below_floor=is.true&order=subdomain_code"),
      ]);
      return { sweep: sweeps[0] ?? null, belowFloor };
    },
    probe: (url) => probeUrl(url),
    async claude(req) {
      const { default: Anthropic } = await import("@anthropic-ai/sdk");
      const client = new Anthropic();
      const base = {
        model: req.model, max_tokens: req.maxTokens, system: req.system,
        messages: [{ role: "user" as const, content: req.user }],
        ...(req.effort ? { output_config: { effort: req.effort as "low" | "medium" | "high" | "xhigh" | "max" } } : {}),
      };
      const msg = supportsServerFallback(req.model)
        ? await client.beta.messages.create({ ...base, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
        : await client.messages.create(base);
      if (msg.stop_reason === "refusal") throw new Error(`model refused (${msg.stop_details?.category ?? "no category"})`);
      const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      return { text, usage: msg.usage as UsageLike, requestId: msg.id };
    },
    now: () => new Date(),
  };
}
