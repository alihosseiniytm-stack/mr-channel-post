// KICK hl-whales (T10-86, 2026-12-05). GitHub drops scheduled runs of hl-whales.yml (cron 17 */6 -> ~2x/day, gaps 10.9-24.8h > 9h warehouse sentinel).
// Post-publish fail-open step of static-snap.yml: starts hl-whales.yml on main when no run is active and newest non-cancelled/skipped run is older than 6 h.
// FAIL-OPEN: every error = no kick + exit 0 (unknown is never "old"). Only GITHUB_TOKEN. Off = repo variable HLW_KICK=off. Plan B = cron in hl-whales.yml.
import { pathToFileURL } from "node:url";
export const GAP_S = 6 * 60 * 60; // 360 min = 6 h (matches hl-whales.yml cron 17 */6)
const ACTIVE_STATUSES = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
const IGNORED_CONCLUSIONS = new Set(["cancelled", "skipped"]);

// runsJson = GitHub "list workflow runs" reply, null when it could not be read
export function decide(runsJson, nowMs, sw, gapS = GAP_S) {
  if (String(sw || "").trim().toLowerCase() === "off") return { kick: false, why: "HLW_KICK=off" };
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
    if (String(env.HLW_KICK || "").trim().toLowerCase() === "off") { log("hl-whales kick: no (HLW_KICK=off)"); return "off"; }
    const base = "https://api.github.com/repos/" + env.GITHUB_REPOSITORY + "/actions/workflows/hl-whales.yml";
    const headers = { Authorization: "Bearer " + env.GH_TOKEN, accept: "application/vnd.github+json", "content-type": "application/json" };
    const r = await f(base + "/runs?per_page=10", { headers, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { log("hl-whales kick: no (runs HTTP " + r.status + ")"); return "error"; }
    const d = decide(await r.json(), nowMs, env.HLW_KICK);
    if (!d.kick) { log("hl-whales kick: no (" + d.why + ")"); return "no"; }
    const p = await f(base + "/dispatches", { method: "POST", headers, body: JSON.stringify({ ref: "main" }), signal: AbortSignal.timeout(8000) });
    log("hl-whales kick: " + (p.ok ? "dispatched" : "dispatch failed HTTP " + p.status) + " (" + d.why + ")");
    return p.ok ? "kicked" : "error";
  } catch (e) { log("hl-whales kick: no (error: " + String((e && e.message) || e).slice(0, 80) + ")"); return "error"; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { await main(); process.exit(0); }
