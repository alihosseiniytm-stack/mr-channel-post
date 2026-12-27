// Snapshot of public CoinGecko data for MarketRadar (top-200 table with sparklines + contract addresses of the top 1000). Runs on GitHub Actions because CoinGecko rate-limits shared Cloudflare Worker addresses. Public data only.
import fs from "node:fs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = async (u) => { for (let a = 0; a < 5; a++) { try { const r = await fetch(u, { headers: { accept: "application/json", "user-agent": "MarketRadar-snapshot" } }); if (r.status === 429) { await sleep(30000); continue; } if (!r.ok) return null; return await r.json(); } catch (e) { await sleep(3000); } } return null; };
fs.mkdirSync("data", { recursive: true });
const m1 = await J("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=200&page=1&sparkline=true&price_change_percentage=24h");
if (Array.isArray(m1) && m1.length > 100) { const slim = m1.map((c) => { const sp = c.sparkline_in_7d && c.sparkline_in_7d.price; return Object.assign({}, c, { sparkline_in_7d: sp ? { price: sp.filter((_, i) => i % 6 === 0) } : undefined }); }); fs.writeFileSync("data/markets.json", JSON.stringify(slim)); }
else {
  // Stage 9.0 (D398): GitHub-only fallback when CoinGecko 429s — refresh prices/24h% on existing markets.json via keyless CoinPaprika/Binance
  console.log("markets: CG unavailable, trying fallback (CoinPaprika + Binance)");
  try {
    const old = JSON.parse(fs.readFileSync("data/markets.json", "utf8"));
    const nowIso = new Date().toISOString();
    const bn = await J("https://api.binance.com/api/v3/ticker/24hr");
    const bnMap = new Map();
    if (Array.isArray(bn)) {
      for (const t of bn) {
        if (typeof t.symbol === "string" && t.symbol.endsWith("USDT")) {
          const sym = t.symbol.slice(0, -4).toLowerCase();
          bnMap.set(sym, { price: Number(t.lastPrice), chg: Number(t.priceChangePercent), vol: Number(t.quoteVolume) });
        }
      }
    }
    const cp = await J("https://api.coinpaprika.com/v1/tickers?limit=250");
    const cpMap = new Map();
    if (Array.isArray(cp)) {
      for (const t of cp) {
        const q = t.quotes && t.quotes.USD;
        if (t.symbol && q && Number(q.price) > 0) {
          const sym = String(t.symbol).toLowerCase();
          if (!cpMap.has(sym)) cpMap.set(sym, { price: Number(q.price), chg: Number(q.percent_change_24h), mcap: Number(q.market_cap), vol: Number(q.volume_24h) });
        }
      }
    }
    let updated = 0;
    if (Array.isArray(old) && old.length > 50 && (bnMap.size > 50 || cpMap.size > 50)) {
      const next = old.map((c) => {
        const sym = String(c.symbol || "").toLowerCase();
        const b = bnMap.get(sym), p = cpMap.get(sym);
        const px = (b && b.price > 0) ? b.price : (p && p.price > 0 ? p.price : c.current_price);
        const chg = (b && isFinite(b.chg)) ? b.chg : (p && isFinite(p.chg) ? p.chg : c.price_change_percentage_24h);
        if (px !== c.current_price || chg !== c.price_change_percentage_24h) updated++;
        return Object.assign({}, c, {
          current_price: px,
          price_change_percentage_24h: chg,
          price_change_percentage_24h_in_currency: chg,
          market_cap: (p && p.mcap > 0) ? p.mcap : c.market_cap,
          total_volume: (p && p.vol > 0) ? p.vol : c.total_volume,
          last_updated: nowIso
        });
      });
      if (updated > 20) {
        fs.writeFileSync("data/markets.json", JSON.stringify(next));
        console.log("markets: fallback refreshed", updated, "coins at", nowIso);
      } else console.log("markets: fallback insufficient updates (" + updated + "), keeping old file");
    }
  } catch (e) { console.log("markets: fallback error:", e && e.message || e); }
}
const all = [...(Array.isArray(m1) ? m1 : [])];
for (const p of [2, 3, 4]) { await sleep(8000); const m = await J(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${p}&sparkline=false`); if (Array.isArray(m)) all.push(...m); }
await sleep(8000);
const list = await J("https://api.coingecko.com/api/v3/coins/list?include_platform=true");
if (Array.isArray(list) && all.length > 150) {
  const want = new Set(all.map((c) => c.id)), keep = ["solana", "ethereum", "binance-smart-chain", "robinhood", "base", "arbitrum-one", "polygon-pos", "optimistic-ethereum", "hyperevm", "zksync", "mantle", "linea", "scroll", "avalanche", "sonic", "berachain", "unichain", "blast", "mode", "xdai", "celo", "cronos", "ink", "abstract", "world-chain", "ronin", "flare-network", "kaia", "monad", "sei-v2", "taiko", "moonbeam"];
  const out = {};
  for (const c of list) { if (!want.has(c.id)) continue; const o = {}; for (const k of keep) if (c.platforms && c.platforms[k]) o[k] = c.platforms[k]; out[c.id] = o; }
  fs.writeFileSync("data/platforms.json", JSON.stringify(out));
  console.log("platforms for", Object.keys(out).length, "coins");
} else console.log("platform list: no data, keeping the old file");
// T21-05 (2026-11-04): GeckoTerminal trending pools for the Mini App pump tab. GeckoTerminal rate-limits the shared Cloudflare
// Worker addresses; the bot /gt proxy (src/floor3/gt_proxy.js) serves this copy (labeled with its age) when the live call is refused.
for (const net of ["solana", "eth", "bsc", "robinhood"]) {
  const g = await J("https://api.geckoterminal.com/api/v2/networks/" + net + "/trending_pools?page=1&include=base_token");
  if (g && Array.isArray(g.data) && g.data.length) fs.writeFileSync("data/gt_trending_" + net + ".json", JSON.stringify({ mrw_snap_at: new Date().toISOString(), data: g.data, included: g.included || [] }));
  else console.log("gt " + net + ": no data, keeping the old file");
  await sleep(2500);
}
fs.writeFileSync("data/updated.txt", new Date().toISOString() + "\n");
