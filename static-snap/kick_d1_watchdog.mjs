// KICK d1-watchdog (T10-84, 2026-12-01). GitHub ran its */15 cron only every 2-13 h, so the D1 guard was blind most of the day.
// LAST step of static-snap.yml (after all publishing): starts d1-watchdog.yml when its newest run is older than its planned gap.
// FAIL-OPEN: every error = no kick + exit 0 (unknown is never "old"). Only GITHUB_TOKEN. Off = repo variable D1W_KICK=off.
// dry=false = exactly what a scheduled run does. The watchdog deletes nothing; it sends only its own alarm; on a trip it sets its own KV flag.
import { pathToFileURL } from "node:url";
export const GAP_S = 15 * 60; // d1-watchdog.yml cron */15

// runsJson = GitHub "list workflow runs" reply, null when it could not be read
export function decide(runsJson, nowMs, sw, gapS = GAP_S) {
  if (String(sw || "").trim().toLowerCase() === "off") return { kick: false, why: "D1W_KICK=off" };
  if (!runsJson || !Array.isArray(runsJson.workflow_runs)) return { kick: false, why: "runs unreadable" };
  if (!runsJson.workflow_runs.length) return { kick: true, why: "no run yet" };
  const t = Date.parse(runsJson.workflow_runs[0].created_at);
  if (!Number.isFinite(t)) return { kick: false, why: "newest run has no time" };
  const age = Math.round((nowMs - t) / 1000);
  return { kick: age > gapS, why: "newest run " + age + " s ago (gap " + gapS + " s)" };
}

export async function main(env = process.env, f = fetch, nowMs = Date.now(), log = console.log) {
  try {
    if (String(env.D1W_KICK || "").trim().toLowerCase() === "off") { log("d1-watchdog kick: no (D1W_KICK=off)"); return "off"; }
    const base = "https://api.github.com/repos/" + env.GITHUB_REPOSITORY + "/actions/workflows/d1-watchdog.yml";
    const headers = { Authorization: "Bearer " + env.GH_TOKEN, accept: "application/vnd.github+json", "content-type": "application/json" };
    const r = await f(base + "/runs?per_page=1", { headers, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { log("d1-watchdog kick: no (runs HTTP " + r.status + ")"); return "error"; }
    const d = decide(await r.json(), nowMs, env.D1W_KICK);
    if (!d.kick) { log("d1-watchdog kick: no (" + d.why + ")"); return "no"; }
    const p = await f(base + "/dispatches", { method: "POST", headers, body: JSON.stringify({ ref: "main", inputs: { dry: "false" } }), signal: AbortSignal.timeout(8000) });
    log("d1-watchdog kick: " + (p.ok ? "dispatched" : "dispatch failed HTTP " + p.status) + " (" + d.why + ")");
    return p.ok ? "kicked" : "error";
  } catch (e) { log("d1-watchdog kick: no (error: " + String((e && e.message) || e).slice(0, 80) + ")"); return "error"; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { await main(); process.exit(0); }
