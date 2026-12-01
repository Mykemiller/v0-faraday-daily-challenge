// FDY-376 · AOA-00 — the handler registry the agent worker dispatches to.
// Empty on purpose: each agent (AOA-01 Signal Pipeline first) registers here in
// its own PR, together with its agent_model_routing rows. An agent with events
// but no handler is skipped and left queued — never claimed — so nothing is lost.

import type { AgentHandler } from "./runner.ts";

export const AGENT_HANDLERS: Record<string, AgentHandler> = {};
