// T10-86: kick rule of static-snap/kick_hl_whales.mjs. Run: node tests/test_kick_hl_whales.mjs (CI: kick-test.yml on push)
import assert from "node:assert/strict";
import fs from "node:fs";
import { decide, main, GAP_S } from "../static-snap/kick_hl_whales.mjs";
const now = Date.parse("2026-12-05T13:00:00Z");
const mk = (s, status = "completed", conclusion = "success") => ({ created_at: new Date(now - s * 1000).toISOString(), status, conclusion });
const run = (s, status = "completed", conclusion = "success") => ({ workflow_runs: [mk(s, status, conclusion)] });
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

ok(GAP_S === 21600, "gap = 6 h (21600 s)");
ok(!decide(run(3600), now).kick, "fresh (<6h) = no kick");
ok(!decide(run(21600), now).kick, "exactly 6h = no kick");
ok(decide(run(21601), now).kick, "stale (>6h) = kick");
ok(!decide(run(-30), now).kick, "run time in the future = no kick");
ok(decide({ workflow_runs: [] }, now).kick, "no run at all = kick");

// active run guards: never double-dispatch even if older than gap
for (const st of ["in_progress", "queued", "waiting", "requested", "pending"]) {
  ok(!decide(run(30000, st, null), now).kick, st + " run = no kick");
}
ok(!decide({ workflow_runs: [mk(30000, "completed", "success"), mk(60, "in_progress", null)] }, now).kick, "any active run in list = no kick");

// cancelled/skipped ignored when evaluating freshness
ok(decide({ workflow_runs: [mk(600, "completed", "cancelled"), mk(25000, "completed", "success")] }, now).kick, "cancelled newest + stale prior = kick");
ok(!decide({ workflow_runs: [mk(600, "completed", "skipped"), mk(3600, "completed", "success")] }, now).kick, "skipped newest + fresh prior = no kick");
ok(decide({ workflow_runs: [mk(600, "completed", "cancelled")] }, now).kick, "only cancelled run = kick");

// switch + fail-open on bad/unreadable payloads
for (const sw of ["off", "OFF", " off "]) ok(!decide(run(99999), now, sw).kick, "HLW_KICK off = no kick");
for (const bad of [null, {}, { message: "x" }, { workflow_runs: [{}] }]) ok(!decide(bad, now).kick, "unreadable = no kick");

// network path: nothing may throw, errors never dispatch
const sim = async (env, get, post = { ok: true, status: 204 }) => {
  const calls = [];
  const f = async (u, o) => { calls.push({ u, o }); const x = o.method === "POST" ? post : get; if (x instanceof Error) throw x; return x; };
  return { res: await main({ GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", ...env }, f, now, () => {}), posts: calls.filter((c) => c.o.method === "POST"), calls };
};
const rep = (j) => ({ ok: true, status: 200, json: async () => j });

let s = await sim({}, rep(run(30000)));
ok(s.res === "kicked" && s.posts.length === 1, "stale run = one dispatch");
ok(s.posts[0].u.endsWith("/repos/o/r/actions/workflows/hl-whales.yml/dispatches"), "only hl-whales can be started");
assert.deepEqual(JSON.parse(s.posts[0].o.body), { ref: "main" }); n++;
s = await sim({}, rep(run(3600))); ok(s.res === "no" && !s.posts.length, "fresh run = no dispatch");
s = await sim({}, rep(run(30000, "in_progress", null))); ok(s.res === "no" && !s.posts.length, "in_progress = no dispatch");
s = await sim({ HLW_KICK: "off" }, rep(run(30000))); ok(s.res === "off" && !s.calls.length, "HLW_KICK=off = no request at all");
s = await sim({}, { ok: false, status: 403 }); ok(s.res === "error" && !s.posts.length, "HTTP 403 = no kick, no failure");
s = await sim({}, new Error("timeout")); ok(s.res === "error" && !s.posts.length, "timeout = no kick, no failure");
s = await sim({}, { ok: true, status: 200, json: async () => { throw new Error("bad json"); } }); ok(s.res === "error" && !s.posts.length, "bad JSON = no kick");
s = await sim({}, rep(run(30000)), { ok: false, status: 500 }); ok(s.res === "error", "dispatch refused = no failure");

// workflow wiring: after all publish steps, fail-open, time limit, switch
const y = fs.readFileSync(new URL("../.github/workflows/static-snap.yml", import.meta.url), "utf8").replace(/\r/g, "");
const pubEnd = y.indexOf("firestore_sink.mjs");
const kickIdx = y.indexOf("kick_hl_whales.mjs");
ok(pubEnd > 0 && kickIdx > pubEnd, "hl-whales kick runs after all publish steps");
const stepStart = y.lastIndexOf("\n      - ", kickIdx);
const nextStep = y.indexOf("\n      - ", kickIdx);
const step = y.slice(stepStart, nextStep === -1 ? y.length : nextStep);
for (const t of ["kick_hl_whales.mjs", "continue-on-error: true", "timeout-minutes: 1", "vars.HLW_KICK != 'off'"]) ok(step.includes(t), "hl-whales kick step has: " + t);

console.log("PASS " + n + " hl-whales kick checks");
