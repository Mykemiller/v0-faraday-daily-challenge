// FDY-591 (ADM-1.7i) — the gate decided in src/proxy.ts, before any gated route renders.
// Run: npm run test:faraday-gate. No network: the gate's fetch is injected (or the guard itself).
// The end-to-end leak check (real `next start`, RSC requests included) is scripts/faraday-gate-carveout-smoke.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GATE_HEADER_APP, GATE_HEADER_EMAIL, GATE_HEADER_VIEW, GATE_ROUTE, GATED_APPS,
  decideGate, gateRequestHeaders, gatedAppFor, hasGateHeaders, readGateHeaders, stripGateHeaders,
} from "./faradayGateProxy.ts";
import { INTELLIGENT_ALERT_APP, INTELLIGENT_ALERT_GATE_API, PREDICTS_APP, type PredictsGuardResult } from "./faradayGate.ts";
import { clearGateCache, type GateServerConfig } from "./faraday-gate/server/check.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "..");
const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");
const URL_ = "https://ycadmmngkdhvpcsrcuaq.supabase.co";

/** A gate config whose estate_entitled always gives `answer` (or fails), counting the calls. */
function counting(answer: Record<string, unknown> | "fail") {
  const calls = { n: 0 };
  const f = (async () => {
    calls.n++;
    if (answer === "fail") return new Response("nope", { status: 500 });
    return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  const cfg: GateServerConfig = { supabaseUrl: URL_, serviceKey: "svc", anonKey: "anon", fetchImpl: f };
  return { cfg, calls };
}

const OPEN = { allowed: true, reason: "open", mode: "open" };
const NO_GRANT = { allowed: false, reason: "no_grant", mode: "invite" };

// ── which paths are gated ─────────────────────────────────────────────────────────────────────────
test("gated paths map to their app (incl. encoded, doubled and trailing slashes)", () => {
  for (const p of ["/predicts", "/predicts/", "/predicts/record", "/predicts/receipts", "/predicts/movers", "/predicts/following",
    "/predicts/abc-123", "/predicts/company/acme", "//predicts//record/", "/pr%65dicts/record"]) {
    assert.equal(gatedAppFor(p), PREDICTS_APP, p);
  }
  for (const p of ["/intelligent-alert", "/intelligent-alert/", "/intelligent-alert/anything"]) {
    assert.equal(gatedAppFor(p), INTELLIGENT_ALERT_APP, p);
  }
});

test("carve-outs, the gate route, gate API, assets and other pages are never gated", () => {
  for (const p of ["/predicts/preferences", "/predicts/preferences/", "/predicts/preferences/x", "/predicts/pr%65ferences",
    "/predicts/manifest.webmanifest", "/predicts/sw.js", "/predicts/icon.png",
    "/predicts/abc-123/opengraph-image-1tpl4f", "/predicts/abc-123/opengraph-image",
    GATE_ROUTE, "/api/faraday-gate/code", "/api/faraday-gate/intelligentalert/verify", "/_next/static/chunks/a.js",
    "/", "/challenge", "/predictsx", "/intelligent-alertx", "/api/predicts", "/live-agent", "/jurisdiction-watch"]) {
    assert.equal(gatedAppFor(p), null, p);
  }
});

test("a path that is not gated makes no gate call at all", async () => {
  let called = 0;
  const guardAppImpl = (async () => { called++; throw new Error("must not run"); }) as never;
  for (const p of ["/predicts/preferences", GATE_ROUTE, "/api/faraday-gate/code", "/challenge"]) {
    assert.deepEqual(await decideGate(p, null, { guardAppImpl }), { kind: "pass" }, p);
  }
  assert.equal(called, 0);
});

// ── policies (real guard, injected fetch) ─────────────────────────────────────────────────────────
test("mode open: passes on the mode probe alone (no identity lookup, one cached call)", async () => {
  clearGateCache();
  const { cfg, calls } = counting(OPEN);
  assert.deepEqual(await decideGate("/predicts/record", "fgate_at=whatever", { cfg, enforce: true }), { kind: "pass" });
  assert.deepEqual(await decideGate("/predicts/record", null, { cfg, enforce: true }), { kind: "pass" });
  assert.equal(calls.n, 1, "the second request is served from the gate's 60 s cache");
});

test("mode invite, no grant: each gated app gets the request view", async () => {
  clearGateCache();
  const { cfg } = counting(NO_GRANT);
  assert.deepEqual(await decideGate("/predicts/record", null, { cfg, enforce: true }), { kind: "gate", app: PREDICTS_APP, view: "request", email: null });
  assert.deepEqual(await decideGate("/intelligent-alert", null, { cfg, enforce: true }), { kind: "gate", app: INTELLIGENT_ALERT_APP, view: "request", email: null });
});

test("probe error passes through unless FARADAY_GATE_ENFORCE is exactly \"1\"", async () => {
  clearGateCache();
  const { cfg } = counting("fail");
  assert.deepEqual(await decideGate("/predicts", null, { cfg, enforce: false }), { kind: "pass" });
  assert.deepEqual(await decideGate("/predicts", null, { cfg, enforce: true }), { kind: "gate", app: PREDICTS_APP, view: "unavailable", email: null });
});

// ── each denial view (injected guard) ─────────────────────────────────────────────────────────────
function guardSaying(view: PredictsGuardResult["view"], email: string | null) {
  const seen: Array<{ app: string; cookie: string | null | undefined }> = [];
  const impl = (async (app: string, opts: { cookieHeader?: string | null }) => {
    seen.push({ app, cookie: opts.cookieHeader });
    return {
      pass: view === "pass", view, email, identitySource: email ? "gate" : "none", failOpen: false,
      entitlement: { allowed: view === "pass", reason: "x", mode: "invite", role: null, grant_kind: null, expires_at: null },
    } as unknown as PredictsGuardResult;
  }) as never;
  return { impl, seen };
}

test("pass, and every denial view with its email, come straight from the app's guard", async () => {
  const pass = guardSaying("pass", "a@b.co");
  assert.deepEqual(await decideGate("/predicts/movers", "c=1", { guardAppImpl: pass.impl }), { kind: "pass" });
  assert.deepEqual(pass.seen, [{ app: PREDICTS_APP, cookie: "c=1" }], "the raw Cookie header reaches the guard");
  for (const view of ["request", "expired", "waitlist", "unavailable"] as const) {
    const g = guardSaying(view, view === "request" ? null : "a@b.co");
    assert.deepEqual(await decideGate("/intelligent-alert", null, { guardAppImpl: g.impl }),
      { kind: "gate", app: INTELLIGENT_ALERT_APP, view, email: view === "request" ? null : "a@b.co" }, view);
  }
});

// ── headers: stripped, set, read back ─────────────────────────────────────────────────────────────
test("spoofed x-faraday-gate-* headers are stripped from every request", () => {
  const incoming = new Headers({ cookie: "a=1", "X-Faraday-Gate-View": "waitlist", "x-faraday-gate-app": "predicts", "x-faraday-gate-email": "evil%40x.co", "x-faraday-gate-anything": "1", accept: "text/html" });
  assert.equal(hasGateHeaders(incoming), true);
  const out = stripGateHeaders(incoming);
  assert.equal(hasGateHeaders(out), false);
  assert.equal(out.get("cookie"), "a=1");
  assert.equal(out.get("accept"), "text/html");
  assert.equal(hasGateHeaders(new Headers({ cookie: "a=1" })), false);
});

test("the rewrite carries only the proxy's own app/view/email, never the client's", () => {
  const incoming = new Headers({ "x-faraday-gate-view": "waitlist", "x-faraday-gate-email": "evil%40x.co", rsc: "1" });
  const h = gateRequestHeaders(incoming, { kind: "gate", app: PREDICTS_APP, view: "request", email: null });
  assert.equal(h.get(GATE_HEADER_APP), PREDICTS_APP);
  assert.equal(h.get(GATE_HEADER_VIEW), "request");
  assert.equal(h.get(GATE_HEADER_EMAIL), null, "a spoofed email does not survive");
  assert.equal(h.get("rsc"), "1");
  const h2 = gateRequestHeaders(new Headers(), { kind: "gate", app: INTELLIGENT_ALERT_APP, view: "expired", email: "Ünï+tag@b.co" });
  const back = readGateHeaders((n) => h2.get(n));
  assert.ok(back);
  assert.equal(back.view, "expired");
  assert.equal(back.email, "Ünï+tag@b.co");
  assert.equal(back.props.apiBase, INTELLIGENT_ALERT_GATE_API);
  assert.equal(back.props.homeHref, "/intelligent-alert");
});

test("the gate route renders nothing without a valid app and denial view", () => {
  const from = (o: Record<string, string>) => (n: string) => o[n] ?? null;
  assert.equal(readGateHeaders(from({})), null);
  assert.equal(readGateHeaders(from({ [GATE_HEADER_APP]: "predicts" })), null);
  assert.equal(readGateHeaders(from({ [GATE_HEADER_APP]: "predicts", [GATE_HEADER_VIEW]: "pass" })), null);
  assert.equal(readGateHeaders(from({ [GATE_HEADER_APP]: "ispyadc", [GATE_HEADER_VIEW]: "request" })), null);
  assert.equal(readGateHeaders(from({ [GATE_HEADER_APP]: "__proto__", [GATE_HEADER_VIEW]: "request" })), null);
  const ok = readGateHeaders(from({ [GATE_HEADER_APP]: "predicts", [GATE_HEADER_VIEW]: "waitlist" }));
  assert.equal(ok?.props.homeHref, "/predicts");
  assert.equal(ok?.props.apiBase, undefined, "Predicts keeps the default /api/faraday-gate");
});

test("GatePage props match what the layouts render today", () => {
  assert.deepEqual(Object.keys(GATED_APPS).sort(), [INTELLIGENT_ALERT_APP, PREDICTS_APP].sort());
  assert.match(read("app/predicts/(gated)/layout.tsx"), /homeHref="\/predicts"/);
  assert.match(read("app/intelligent-alert/layout.tsx"), /homeHref="\/intelligent-alert"/);
  assert.match(read("app/intelligent-alert/layout.tsx"), /apiBase=\{INTELLIGENT_ALERT_GATE_API\}/);
});

// ── wiring (source checks; proxy.ts imports next/* so it is not loaded here) ─────────────────────
test("proxy.ts decides before render: rewrite (not redirect) to the gate route, headers stripped", () => {
  const proxy = read("proxy.ts");
  assert.match(proxy, /await decideGate\(/);
  assert.match(proxy, /NextResponse\.rewrite\(new URL\(GATE_ROUTE, request\.url\)/);
  assert.match(proxy, /gateRequestHeaders\(request\.headers, gate\)/);
  assert.match(proxy, /stripGateHeaders\(request\.headers\)/);
  assert.match(proxy, /resolveHostRoute\(/, "host routing is kept");
  assert.doesNotMatch(proxy, /redirect\([^)]*GATE_ROUTE/);
});

test("the gate route exists at GATE_ROUTE, reads the proxy headers and 404s without them", () => {
  const page = read(`app${GATE_ROUTE}/page.tsx`);
  assert.match(page, /readGateHeaders\(/);
  assert.match(page, /notFound\(\)/);
  assert.match(page, /<GatePage/);
  assert.match(page, /await connection\(\)/);
});

test("defence in depth: both layouts still run their own gate", () => {
  assert.match(read("app/predicts/(gated)/layout.tsx"), /guardPredicts\(/);
  assert.match(read("app/intelligent-alert/layout.tsx"), /guardIntelligentAlert\(/);
});
