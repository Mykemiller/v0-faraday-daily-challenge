import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { Metadata } from "next";
import GatePage from "@/lib/faraday-gate/ui/GatePage.tsx";
import { readGateHeaders } from "@/lib/faradayGateProxy";

// FDY-591 (ADM-1.7i): the internal gate route. src/proxy.ts REWRITES a refused request for a gated page
// here (status 200, the visitor's URL unchanged), so the real page's server component never runs and none
// of its RSC payload can reach a refused visitor. The app, view and email arrive in request headers the
// proxy sets after stripping any client-sent copy; without them (a direct visit) this route is a 404.
// It renders the same <GatePage/> with the same props as the gated layouts, which keep their own gate
// as defence in depth (src/app/predicts/(gated)/layout.tsx, src/app/intelligent-alert/layout.tsx).
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function FaradayGateRoute() {
  await connection();
  const h = await headers();
  const gate = readGateHeaders((name) => h.get(name));
  if (!gate) notFound();
  const { props, view, email } = gate;
  return (
    <GatePage
      app={props.app}
      appName={props.appName}
      homeHref={props.homeHref}
      copy={props.copy}
      view={view}
      email={email}
      {...(props.apiBase ? { apiBase: props.apiBase } : {})}
    />
  );
}
