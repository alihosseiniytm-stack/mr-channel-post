import test from "node:test";
import assert from "node:assert/strict";
import { GAP_S, decide, main } from "../static-snap/kick_static_snap.mjs";

const NOW = Date.parse("2026-12-26T14:00:00Z");
const ago = (s) => new Date(NOW - s * 1000).toISOString();

test("SNAP_KICK=off disables dispatch", () => {
  assert.equal(decide({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: ago(3600) }] }, NOW, "off").kick, false);
});

test("unreadable or null runs JSON fails open (no kick)", () => {
  assert.equal(decide(null, NOW, "").kick, false);
  assert.equal(decide({}, NOW, "").kick, false);
});

test("active queued/in_progress run prevents duplicate kick", () => {
  for (const status of ["queued", "in_progress", "waiting", "pending"]) {
    const res = decide({ workflow_runs: [{ status, conclusion: null, created_at: ago(3600) }] }, NOW, "");
    assert.equal(res.kick, false);
  }
});

test("fresh run under GAP_S does not kick; stale run over GAP_S kicks", () => {
  assert.equal(GAP_S, 720);
  assert.equal(decide({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: ago(300) }] }, NOW, "").kick, false);
  assert.equal(decide({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: ago(721) }] }, NOW, "").kick, true);
});

test("cancelled and skipped runs are ignored when finding newest effective run", () => {
  const runs = {
    workflow_runs: [
      { status: "completed", conclusion: "cancelled", created_at: ago(60) },
      { status: "completed", conclusion: "skipped", created_at: ago(120) },
      { status: "completed", conclusion: "success", created_at: ago(900) }
    ]
  };
  assert.equal(decide(runs, NOW, "").kick, true);
});

test("main() dispatches HTTP 204 when stale and fails open on HTTP 500", async () => {
  const calls = [];
  const logs = [];
  const resOk = await main(
    { GITHUB_REPOSITORY: "o/r", GH_TOKEN: "tok", SNAP_KICK: "" },
    async (url, opts) => {
      calls.push({ url, method: opts.method || "GET" });
      if ((opts.method || "GET") === "POST") return { ok: true, status: 204 };
      return {
        ok: true,
        status: 200,
        json: async () => ({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: ago(1800) }] })
      };
    },
    NOW,
    (m) => logs.push(m)
  );
  assert.equal(resOk, "kicked");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, "POST");
  assert.match(logs[0], /dispatched/);

  const resErr = await main(
    { GITHUB_REPOSITORY: "o/r", GH_TOKEN: "tok", SNAP_KICK: "" },
    async () => ({ ok: false, status: 500 }),
    NOW,
    () => {}
  );
  assert.equal(resErr, "error");
});
