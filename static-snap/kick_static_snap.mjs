// KICK static-snap (GitHub-native self-healing cron mesh, $0, zero PAT).
// When GitHub drops scheduled runs of static-snap.yml (creating 5-6 h freshness gaps),
// sibling workflows (uptime, surge, d1-watchdog, mkt-snapshot, feed-watchdog, x-post)
// call this fail-open step with built-in GITHUB_TOKEN to wake static-snap if stale > 12 min.
// FAIL-OPEN: any error = no kick + exit 0. Stop switch: repo variable SNAP_KICK=off.
import { pathToFileURL } from "node:url";

export const GAP_S = 12 * 60; // 720 s = 12 min
const ACTIVE_STATUSES = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
const IGNORED_CONCLUSIONS = new Set(["cancelled", "skipped"]);

export function decide(runsJson, nowMs, sw, gapS = GAP_S) {
  if (String(sw || "").trim().toLowerCase() === "off") return { kick: false, why: "SNAP_KICK=off" };
  if (!runsJson || !Array.isArray(runsJson.workflow_runs)) return { kick: false, why: "runs unreadable" };
  if (!runsJson.workflow_runs.length) return { kick: true, why: "no run yet" };
  const active = runsJson.workflow_runs.find((r) => ACTIVE_STATUSES.has(String((r && r.status) || "").trim().toLowerCase()));
  if (active) return { kick: false, why: "run already " + String(active.status).trim().toLowerCase() };
  const effective = runsJson.workflow_runs.filter((r) => !IGNORED_CONCLUSIONS.has(String((r && r.conclusion) || "").trim().toLowerCase()));
  if (!effective.length) return { kick: true, why: "no effective run yet" };
  const t = Date.parse(effective[0].created_at);
  if (!Number.isFinite(t)) return { kick: false, why: "newest run has no time" };
  const age = Math.round((nowMs - t) / 1000);
  return { kick: age > gapS, why: "newest run " + age + " s ago (gap " + gapS + " s)" };
}

export async function main(env = process.env, f = fetch, nowMs = Date.now(), log = console.log) {
  try {
    if (String(env.SNAP_KICK || "").trim().toLowerCase() === "off") {
      log("static-snap kick: no (SNAP_KICK=off)");
      return "off";
    }
    const base = "https://api.github.com/repos/" + env.GITHUB_REPOSITORY + "/actions/workflows/static-snap.yml";
    const headers = {
      Authorization: "Bearer " + env.GH_TOKEN,
      accept: "application/vnd.github+json",
      "content-type": "application/json"
    };
    const r = await f(base + "/runs?per_page=10", { headers, signal: AbortSignal.timeout(8000) });
    if (!r.ok) {
      log("static-snap kick: no (runs HTTP " + r.status + ")");
      return "error";
    }
    const d = decide(await r.json(), nowMs, env.SNAP_KICK);
    if (!d.kick) {
      log("static-snap kick: no (" + d.why + ")");
      return "no";
    }
    const p = await f(base + "/dispatches", {
      method: "POST",
      headers,
      body: JSON.stringify({ ref: "main" }),
      signal: AbortSignal.timeout(8000)
    });
    log("static-snap kick: " + (p.ok ? "dispatched" : "dispatch failed HTTP " + p.status) + " (" + d.why + ")");
    return p.ok ? "kicked" : "error";
  } catch (e) {
    log("static-snap kick: no (error: " + String((e && e.message) || e).slice(0, 80) + ")");
    return "error";
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
  process.exit(0);
}
