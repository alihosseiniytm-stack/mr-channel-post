// T10-84: kick rule of static-snap/kick_d1_watchdog.mjs. Run: node tests/test_kick_d1_watchdog.mjs (CI: kick-test.yml on push)
import assert from "node:assert/strict";
import fs from "node:fs";
import { decide, main, GAP_S } from "../static-snap/kick_d1_watchdog.mjs";
const now = Date.parse("2026-12-01T22:00:00Z"), run = (s) => ({ workflow_runs: [{ created_at: new Date(now - s * 1000).toISOString() }] });
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
ok(GAP_S === 900, "gap = 15 min");
ok(!decide(run(60), now).kick, "too new = no kick");
ok(!decide(run(900), now).kick, "exactly the gap = no kick");
ok(decide(run(901), now).kick, "too old = kick");
ok(!decide(run(-30), now).kick, "run time in the future = no kick");
ok(decide({ workflow_runs: [] }, now).kick, "no run at all = kick");
for (const sw of ["off", "OFF", " off "]) ok(!decide(run(9999), now, sw).kick, "variable off = no kick");
for (const bad of [null, {}, { message: "x" }, { workflow_runs: [{}] }]) ok(!decide(bad, now).kick, "unreadable = no kick");
// network path: nothing may throw, errors never dispatch
const sim = async (env, get, post = { ok: true, status: 204 }) => {
  const calls = [];
  const f = async (u, o) => { calls.push({ u, o }); const x = o.method === "POST" ? post : get; if (x instanceof Error) throw x; return x; };
  return { res: await main({ GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", ...env }, f, now, () => {}), posts: calls.filter((c) => c.o.method === "POST"), calls };
};
const rep = (j) => ({ ok: true, status: 200, json: async () => j });
let s = await sim({}, rep(run(5000)));
ok(s.res === "kicked" && s.posts.length === 1, "old run = one dispatch");
ok(s.posts[0].u.endsWith("/repos/o/r/actions/workflows/d1-watchdog.yml/dispatches"), "only d1-watchdog can be started");
assert.deepEqual(JSON.parse(s.posts[0].o.body), { ref: "main", inputs: { dry: "false" } }); n++;
s = await sim({}, rep(run(60))); ok(s.res === "no" && !s.posts.length, "new run = no dispatch");
s = await sim({ D1W_KICK: "off" }, rep(run(5000))); ok(s.res === "off" && !s.calls.length, "off = no request at all");
s = await sim({}, { ok: false, status: 403 }); ok(s.res === "error" && !s.posts.length, "HTTP 403 = no kick, no failure");
s = await sim({}, new Error("timeout")); ok(s.res === "error" && !s.posts.length, "timeout = no kick, no failure");
s = await sim({}, { ok: true, status: 200, json: async () => { throw new Error("bad json"); } }); ok(s.res === "error" && !s.posts.length, "bad JSON = no kick");
s = await sim({}, rep(run(5000)), { ok: false, status: 500 }); ok(s.res === "error", "dispatch refused = no failure");
// workflow wiring: last step, fail-open, time limit, switch
const y = fs.readFileSync(new URL("../.github/workflows/static-snap.yml", import.meta.url), "utf8").replace(/\r/g, "");
const last = y.slice(y.lastIndexOf("\n      - "));
for (const t of ["kick_d1_watchdog.mjs", "continue-on-error: true", "timeout-minutes: 1", "vars.D1W_KICK != 'off'"]) ok(last.includes(t), "last static-snap step has: " + t);
console.log("PASS " + n + " kick checks");
