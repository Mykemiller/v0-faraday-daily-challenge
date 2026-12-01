// GET /api/cron/agent-worker — every 5 minutes (vercel.json). FDY-376 · AOA-00.
//
// Wakes each agent that has due inbox events, is enabled and whose lease is free
// (agent_due_agents), and runs it once through its registered handler. The
// pg_cron job `agent-platform-tick` (every minute) is what turns timers into
// events and reaps dead leases; this route only does the work. An agent with no
// registered handler is skipped without claiming its events.
//
// Auth: CRON_SECRET Bearer, same pattern as the other cron routes.

import { PlatformClient, platformSvc } from "@/lib/agent-platform/client";
import { AGENT_HANDLERS } from "@/lib/agent-platform/handlers";
import { runAgentOnce, type RunReport } from "@/lib/agent-platform/runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`)
    return new Response("Unauthorized", { status: 401 });

  const s = platformSvc();
  if (!s) return Response.json({ ok: false, error: "SUPABASE_SERVICE_ROLE_KEY not set" }, { status: 500 });
  const client = new PlatformClient(s);
  const holder = `vercel:${process.env.VERCEL_DEPLOYMENT_ID ?? "local"}:${Date.now()}`;

  try {
    const due = await client.dueAgents();
    const reports: Record<string, RunReport | { ran: false; reason: string }> = {};
    for (const { agent_key } of due) {
      const handler = AGENT_HANDLERS[agent_key];
      if (!handler) { reports[agent_key] = { ran: false, reason: "no_handler" }; continue; }
      reports[agent_key] = await runAgentOnce(client, agent_key, handler, { holder });
    }
    if (due.length) console.log(`[agent-worker] ${JSON.stringify(reports)}`);
    return Response.json({ ok: true, due: due.length, reports });
  } catch (err) {
    console.error(JSON.stringify({ at: "cron-agent-worker", error: String(err).slice(0, 300) }));
    return Response.json({ ok: false, error: String(err).slice(0, 300) }, { status: 500 });
  }
}
