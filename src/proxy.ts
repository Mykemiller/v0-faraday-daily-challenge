// CC-DC-CANONICAL-DOMAIN-1.0 — edge-runtime wiring for the host map.
//
// Next 16 renamed the `middleware` convention to `proxy`. This file is only the
// wiring: the decision itself lives in src/lib/hosts.ts as a pure function, so
// it can be unit-tested (src/lib/hosts.test.ts) instead of discovered in
// production.
//
// ⚠️ CC-ACADEMY-PLAYER composes HERE. The academy branch owns routing on
// faraday-player.com via src/lib/academy/player-host.ts. When it rebases onto
// main, its player-host rules slot in at the marked point below — AFTER
// resolveHostRoute, so a DC page path on the player domain 308s to the DC domain
// and everything else keeps the Academy's behaviour byte-for-byte. Do not add a
// second host router; extend resolveHostRoute or chain it here.
//
// FDY-591 (ADM-1.7i) composes HERE too: the Faraday beta access gate is decided before any gated route
// renders. The decision is pure (src/lib/faradayGateProxy.ts, tested in src/lib/faraday-gate-proxy.test.ts);
// this file only wires it. Order: host routing first (a cross-host 308 never needs a gate decision), then
// the gate on the path that will actually be served. A refused request is REWRITTEN (status 200, URL
// unchanged) to the internal gate route, which gets the view and email in request headers set here;
// any client-sent copy of those headers is stripped from every request first, so they cannot be spoofed.
// Paths outside the gated prefixes, and every carve-out, pass with no gate call at all.

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { resolveHostRoute } from "@/lib/hosts";
import { GATE_ROUTE, decideGate, gateRequestHeaders, hasGateHeaders, stripGateHeaders } from "@/lib/faradayGateProxy";

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const route = resolveHostRoute(request.headers.get("host"), pathname, search);

  if (route.kind === "redirect") {
    // `route.to` is already absolute (it names the canonical origin), and the
    // query string is baked in by dcCanonicalUrl.
    return NextResponse.redirect(route.to, route.status);
  }

  const served = route.kind === "rewrite" ? route.to : pathname;
  const gate = await decideGate(served, request.headers.get("cookie"));
  if (gate.kind === "gate") {
    return NextResponse.rewrite(new URL(GATE_ROUTE, request.url), {
      request: { headers: gateRequestHeaders(request.headers, gate) },
    });
  }

  // Only rebuild the request headers when the client sent an x-faraday-gate-* header to strip;
  // otherwise the request goes on exactly as it did before FDY-591.
  const init = hasGateHeaders(request.headers) ? { request: { headers: stripGateHeaders(request.headers) } } : undefined;
  if (route.kind === "rewrite") {
    return NextResponse.rewrite(new URL(`${route.to}${search}`, request.url), init);
  }
  return NextResponse.next(init);
}

export const config = {
  // Static assets never need a host decision, and excluding them here keeps the
  // proxy off the hot path for every image and chunk. Page and API routes still
  // pass through; src/lib/hosts.ts is what guarantees /api/* is never redirected.
  // FDY-591: the gate keeps this matcher (narrowing it would drop host routing). It is scoped by path
  // inside src/lib/faradayGateProxy.ts instead: only /predicts/* (minus carve-outs) and
  // /intelligent-alert/* ever reach the guard; and the broad matcher is what lets the header strip
  // also cover direct requests to the internal gate route.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
