// FDY-376 · AOA-00 — the handler registry the agent worker dispatches to.
// An agent with events but no handler is skipped and left queued (never
// claimed), so nothing is lost. Each agent registers here in its own PR together
// with its agent_model_routing rows; registration does not enable it — that is
// agent_registry.enabled, which Myke flips.

import type { AgentHandler } from "./runner.ts";
import { platformSvc } from "./client.ts";
import { makeSignalPipelineHandler, productionDeps as signalPipelineDeps } from "./agents/signal-pipeline.ts";

export const AGENT_HANDLERS: Record<string, AgentHandler> = {
  // AOA-01 · FDY-377
  "signal-pipeline": makeSignalPipelineHandler(() => {
    const svc = platformSvc();
    if (!svc) throw new Error("SUPABASE_SERVICE_ROLE_KEY not set");
    return signalPipelineDeps(svc);
  }),
};
