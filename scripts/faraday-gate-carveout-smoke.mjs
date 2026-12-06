#!/usr/bin/env node
// FDY-433 (ADM-1.7h) — end-to-end smoke for the Predicts gate carve-out, run against a real
// `next start` of a finished `npm run build`. A local mock answers estate_entitled, so nothing
// touches Supabase and no gate mode changes anywhere.
//
//   npm run build && node scripts/faraday-gate-carveout-smoke.mjs
//
// For each mode it checks: mode "invite" + FARADAY_GATE_ENFORCE=1 → a stranger gets the gate on the
// Predicts board but HTTP 200 and the real page on /predicts/preferences; mode "open" → no gate anywhere.
//
// FDY-591 (ADM-1.7i) adds the leak check: in mode "invite" with no grant, every gated route is requested
// twice — a normal page GET and an RSC request (header `RSC: 1`, what client navigation fetches) — and the
// body must carry the gate and NONE of a string only the real page renders. Before FDY-591 the layout
// returned the gate but the page still rendered in parallel, so its RSC payload reached the visitor.
// In mode "open" the same routes must render the real page (marker present) with no gate.
//
// Ports default to 3999 (app) and 54399 (mock); override with FARADAY_GATE_SMOKE_APP_PORT and
// FARADAY_GATE_SMOKE_MOCK_PORT when another server holds them.
import http from "node:http";
import { spawn } from "node:child_process";

const MOCK_PORT = Number(process.env.FARADAY_GATE_SMOKE_MOCK_PORT || 54399);
const APP_PORT = Number(process.env.FARADAY_GATE_SMOKE_APP_PORT || 3999);

// Every gated route, with a string only that page renders (null: the page needs live Predicts data to
// render anything of its own, so only the gate is checked there).
const GATED = [
  { path: "/predicts", marker: "Calls you can hold us to." },
  { path: "/predicts/record", marker: "Every call is graded when its date arrives" },
  { path: "/predicts/receipts", marker: "hits and misses on the same footing" },
  // Movers redirects to /predicts when the Predicts API reports no movers (always, offline): in mode
  // open that page-own redirect is the "as before" answer.
  { path: "/predicts/movers", marker: "Where Faraday changed its mind", offlineRedirect: "/predicts" },
  { path: "/predicts/following", marker: "Open calls that match your preferences." },
  { path: "/predicts/smoke-forecast-id", marker: null },
  { path: "/predicts/company/smoke-company", marker: null },
  { path: "/intelligent-alert", marker: "the curated editorial publication" },
];
let mode = "invite";

const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.method === "POST" && req.url?.startsWith("/rest/v1/rpc/estate_entitled")) {
      const answer = mode === "open"
        ? { allowed: true, reason: "open", mode: "open" }
        : { allowed: false, reason: "no_grant", mode: "invite" };
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(answer));
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end("{}");
  });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startApp() {
  const env = {
    ...process.env,
    PORT: String(APP_PORT),
    SUPABASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
    SUPABASE_SERVICE_ROLE_KEY: "smoke-test-not-a-key",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "smoke-test-not-a-key",
    FARADAY_GATE_ENFORCE: "1",
    // the mock is local: keep any outbound proxy away from it
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
  };
  try {
    await fetch(`http://127.0.0.1:${APP_PORT}/`);
    throw new Error(`port ${APP_PORT} is already in use; stop that server first`);
  } catch (e) {
    if (String(e?.message).includes("already in use")) throw e;
  }
  // Own process group, so stop() takes down next-server too (killing only the launcher leaves it running).
  const child = spawn("node_modules/.bin/next", ["start", "-p", String(APP_PORT)], { env, stdio: "ignore", detached: true });
  const stop = () => { try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ } };
  for (let i = 0; i < 60; i++) {
    try { await fetch(`http://127.0.0.1:${APP_PORT}/predicts/manifest.webmanifest`); return { stop }; } catch { await sleep(500); }
  }
  stop();
  throw new Error("next start did not come up");
}

const GATE_MARK = /Request demo access|Join the waitlist|data-faraday-gate/;
// In an RSC payload the gate is a client-component reference; its props carry the gate copy's access_key.
const GATE_RSC_MARK = /GatePage|"access_key":"(predicts|intelligentalert)"|data-faraday-gate/;
async function probe(path, { rsc = false } = {}) {
  const headers = rsc ? { RSC: "1", Accept: "text/x-component" } : { Accept: "text/html" };
  const r = await fetch(`http://127.0.0.1:${APP_PORT}${path}`, { redirect: "manual", headers });
  const text = await r.text();
  return { status: r.status, gated: (rsc ? GATE_RSC_MARK : GATE_MARK).test(text), text, location: r.headers.get("location") };
}

let failures = 0;
function expect(label, cond, detail) {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}${detail ? `  (${detail})` : ""}`);
  if (!cond) failures++;
}

await new Promise((r) => mock.listen(MOCK_PORT, "127.0.0.1", r));
try {
  // A fresh server per mode: the gate caches each answer for 60 s, so "invite" must not carry over.
  for (const m of ["invite", "open"]) {
    mode = m;
    const app = await startApp();
    try {
      const board = await probe("/predicts");
      const record = await probe("/predicts/record");
      const prefs = await probe("/predicts/preferences");
      if (m === "invite") {
        expect("invite: /predicts shows the gate", board.gated, `HTTP ${board.status}`);
        expect("invite: /predicts/record shows the gate", record.gated, `HTTP ${record.status}`);
        expect("invite: /predicts/preferences is 200 with no gate", prefs.status === 200 && !prefs.gated, `HTTP ${prefs.status}`);
        // FDY-591 leak check: gate present, page marker absent, on both the HTML and the RSC request.
        for (const { path, marker } of GATED) {
          for (const rsc of [false, true]) {
            const r = await probe(path, { rsc });
            const kind = rsc ? "RSC" : "GET";
            expect(`invite ${kind}: ${path} is 200 with the gate`, r.status === 200 && r.gated, `HTTP ${r.status}`);
            if (marker) expect(`invite ${kind}: ${path} leaks none of the page ("${marker}")`, !r.text.includes(marker));
          }
        }
        const direct = await probe("/faraday-gate");
        expect("invite: the internal gate route is 404 on a direct visit", direct.status === 404, `HTTP ${direct.status}`);
        const spoofed = await fetch(`http://127.0.0.1:${APP_PORT}/faraday-gate`, {
          redirect: "manual",
          headers: { Accept: "text/html", "x-faraday-gate-app": "predicts", "x-faraday-gate-view": "waitlist" },
        });
        expect("invite: spoofed gate headers are stripped (still 404)", spoofed.status === 404, `HTTP ${spoofed.status}`);
        const prefsRsc = await probe("/predicts/preferences", { rsc: true });
        expect("invite RSC: /predicts/preferences is 200 with no gate", prefsRsc.status === 200 && !prefsRsc.gated, `HTTP ${prefsRsc.status}`);
      } else {
        expect("open: /predicts is 200 with no gate", board.status === 200 && !board.gated, `HTTP ${board.status}`);
        expect("open: /predicts/record is 200 with no gate", record.status === 200 && !record.gated, `HTTP ${record.status}`);
        expect("open: /predicts/preferences is 200 with no gate", prefs.status === 200 && !prefs.gated, `HTTP ${prefs.status}`);
        // FDY-591: in mode open every gated route renders the real page, as before.
        for (const { path, marker, offlineRedirect } of GATED) {
          if (!marker) continue;
          const r = await probe(path);
          if (offlineRedirect && r.status === 307 && new URL(r.location ?? "", "http://x").pathname === offlineRedirect) {
            expect(`open GET: ${path} runs the page (its own no-data redirect to ${offlineRedirect}), no gate`, !r.gated, `HTTP ${r.status}`);
            continue;
          }
          expect(`open GET: ${path} renders the page with no gate`, r.status === 200 && !r.gated && r.text.includes(marker), `HTTP ${r.status}`);
        }
      }
    } finally {
      app.stop();
      await sleep(1500);
    }
  }
} finally {
  mock.close();
}
console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
