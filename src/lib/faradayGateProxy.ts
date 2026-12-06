// FDY-591 (ADM-1.7i) — the Faraday beta access gate, decided BEFORE any gated route renders.
//
// Why this exists: in the App Router a layout and its page render in parallel. When the gated layout
// returned <GatePage/>, the page's server component still ran and its RSC payload streamed to the
// refused visitor (verified on /predicts/record and /intelligent-alert in mode "invite"). So the
// decision now also runs in src/proxy.ts (Next 16 proxy, Node runtime), which REWRITES a refused
// request to the internal gate route (GATE_ROUTE) before the real page is ever rendered. The layouts
// keep their own gate as defence in depth.
//
// This file is the pure part: which paths are gated, what the guard says, and which request headers the
// gate route receives. No next/* imports, so `node --test` loads it directly
// (src/lib/faraday-gate-proxy.test.ts). The vendored package (./faraday-gate/) is not touched.

import type { GateCopy, GateView } from "./faraday-gate/core.ts";
import {
  INTELLIGENT_ALERT_APP, INTELLIGENT_ALERT_APP_NAME, INTELLIGENT_ALERT_GATE_API, INTELLIGENT_ALERT_GATE_COPY,
  PREDICTS_APP, PREDICTS_APP_NAME, PREDICTS_GATE_COPY, guardApp, type GuardDeps,
} from "./faradayGate.ts";

/** Internal route the proxy rewrites a refused request to (src/app/faraday-gate/page.tsx). */
export const GATE_ROUTE = "/faraday-gate";

/** Request headers the proxy sets for GATE_ROUTE. Every incoming copy is stripped first (anti-spoof). */
export const GATE_HEADER_PREFIX = "x-faraday-gate-";
export const GATE_HEADER_APP = "x-faraday-gate-app";
export const GATE_HEADER_VIEW = "x-faraday-gate-view";
export const GATE_HEADER_EMAIL = "x-faraday-gate-email";

/** What GATE_ROUTE needs to render the same <GatePage/> the app's layout renders today. */
export interface GatedAppProps {
  app: string;
  appName: string;
  homeHref: string;
  copy: GateCopy;
  apiBase?: string;
}

export const GATED_APPS: Record<string, GatedAppProps> = {
  [PREDICTS_APP]: { app: PREDICTS_APP, appName: PREDICTS_APP_NAME, homeHref: "/predicts", copy: PREDICTS_GATE_COPY },
  [INTELLIGENT_ALERT_APP]: {
    app: INTELLIGENT_ALERT_APP,
    appName: INTELLIGENT_ALERT_APP_NAME,
    homeHref: "/intelligent-alert",
    copy: INTELLIGENT_ALERT_GATE_COPY,
    apiBase: INTELLIGENT_ALERT_GATE_API,
  },
};

/** Gated route prefixes → app. Mirrors the layouts: src/app/predicts/(gated)/ and src/app/intelligent-alert/. */
const GATED_PREFIXES: ReadonlyArray<{ prefix: string; app: string }> = [
  { prefix: "/predicts", app: PREDICTS_APP },
  { prefix: "/intelligent-alert", app: INTELLIGENT_ALERT_APP },
];

/**
 * Paths under a gated prefix that must never meet the gate:
 *   /predicts/preferences — FDY-433 carve-out, src/app/predicts/(open)/ (every digest links here).
 *   anything with a file extension — /predicts/manifest.webmanifest, /predicts/sw.js and other assets.
 *   metadata images — /predicts/[id]/opengraph-image-<hash>: a route handler, so no layout (and so no
 *     gate) ever wrapped it; link previews keep working exactly as before. Listed in the FDY-591 PR as a
 *     gated-app surface with no denial check of its own.
 * /api/faraday-gate/*, /_next/* and GATE_ROUTE are outside every gated prefix, so they never match.
 */
const CARVE_OUTS: readonly RegExp[] = [
  /^\/predicts\/preferences(\/|$)/,
  /\.[a-z0-9]+$/i,
  /\/(opengraph-image|twitter-image)(-[a-z0-9]+)?$/i,
];

/** Decode, collapse repeated slashes and drop a trailing slash, so /pr%65dicts//record/ still matches. */
export function normalizePath(pathname: string): string {
  let p = pathname || "/";
  try {
    p = decodeURIComponent(p);
  } catch {
    /* malformed escape: match on the raw path */
  }
  p = p.replace(/\/{2,}/g, "/");
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p || "/";
}

/** The gated app for a path, or null when the path is not gated (incl. every carve-out). */
export function gatedAppFor(pathname: string): string | null {
  const p = normalizePath(pathname);
  if (CARVE_OUTS.some((re) => re.test(p))) return null;
  for (const { prefix, app } of GATED_PREFIXES) {
    if (p === prefix || p.startsWith(prefix + "/")) return app;
  }
  return null;
}

export type GateDecision =
  | { kind: "pass" }
  | { kind: "gate"; app: string; view: Exclude<GateView, "pass">; email: string | null };

/**
 * Decide one request. Not gated → pass with no network call. Gated → the app's existing guard (guardApp),
 * so every current policy is unchanged: mode "open" passes on the mode probe without resolving identity;
 * a probe error passes through unless FARADAY_GATE_ENFORCE === "1"; real denials are always honoured.
 */
export async function decideGate(
  pathname: string,
  cookieHeader: string | null,
  deps: GuardDeps & { guardAppImpl?: typeof guardApp } = {},
): Promise<GateDecision> {
  const app = gatedAppFor(pathname);
  if (!app) return { kind: "pass" };
  const run = deps.guardAppImpl ?? guardApp;
  const g = await run(app, { cookieHeader }, deps);
  if (g.pass || g.view === "pass") return { kind: "pass" };
  return { kind: "gate", app, view: g.view, email: g.email };
}

/** A copy of the request headers with every client-sent x-faraday-gate-* header removed. */
export function stripGateHeaders(incoming: Headers): Headers {
  const out = new Headers(incoming);
  for (const name of [...out.keys()]) {
    if (name.toLowerCase().startsWith(GATE_HEADER_PREFIX)) out.delete(name);
  }
  return out;
}

/** True when the client sent any x-faraday-gate-* header (so the proxy must forward a stripped copy). */
export function hasGateHeaders(incoming: Headers): boolean {
  for (const name of incoming.keys()) {
    if (name.toLowerCase().startsWith(GATE_HEADER_PREFIX)) return true;
  }
  return false;
}

/** Request headers for the rewrite to GATE_ROUTE: stripped, then the proxy's own app/view/email. */
export function gateRequestHeaders(incoming: Headers, d: Extract<GateDecision, { kind: "gate" }>): Headers {
  const out = stripGateHeaders(incoming);
  out.set(GATE_HEADER_APP, d.app);
  out.set(GATE_HEADER_VIEW, d.view);
  if (d.email) out.set(GATE_HEADER_EMAIL, encodeURIComponent(d.email));
  return out;
}

const DENIAL_VIEWS: ReadonlySet<string> = new Set(["request", "expired", "waitlist", "unavailable"]);

/** What GATE_ROUTE renders, read back from the proxy's headers. Null (→ 404) for anything else. */
export function readGateHeaders(get: (name: string) => string | null): { props: GatedAppProps; view: Exclude<GateView, "pass">; email: string | null } | null {
  const app = get(GATE_HEADER_APP);
  const view = get(GATE_HEADER_VIEW);
  if (!app || !view || !Object.prototype.hasOwnProperty.call(GATED_APPS, app) || !DENIAL_VIEWS.has(view)) return null;
  let email: string | null = null;
  const raw = get(GATE_HEADER_EMAIL);
  if (raw) {
    try {
      email = decodeURIComponent(raw);
    } catch {
      email = null;
    }
  }
  return { props: GATED_APPS[app], view: view as Exclude<GateView, "pass">, email };
}
