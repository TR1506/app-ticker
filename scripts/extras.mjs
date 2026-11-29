// Extra data sources used by fetch-sec.mjs:
//  - insider buying: open-market purchases by company executives, directors
//    and 10% owners, from every Form 4 filed with the SEC
//  - earnings calendar: upcoming earnings dates from Nasdaq

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const INSIDER_DAYS = 30; // keep this many days of purchases
const MIN_BUY = 10000; // ignore purchases under $10k
const MAX_PAGES = 6; // up to 600 feed entries (about 300 filings) per run

async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

export async function fetchInsiders({ secFetch, tag, tags, val, num, decode, cacheDir, outDir }) {
  const stateFile = path.join(cacheDir, 'insiders.json');
  const state = await readJSON(stateFile, { seen: [], buys: [] });
  const seen = new Set(state.seen);

  // 1. Newest Form 4 filings from the SEC's live feed (each filing appears
  //    twice: once for the company, once for the insider; keep the company row).
  const fresh = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const xml = await secFetch(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=4&company=&dateb=&owner=include&start=${page * 100}&count=100&output=atom`);
    const entries = tags(xml, 'entry');
    if (!entries.length) break;
    let hitSeen = false;
    for (const e of entries) {
      const title = decode(tag(e, 'title'));
      if (!/\(Issuer\)\s*$/.test(title)) continue;
      const acc = (tag(e, 'id').match(/accession-number=([\d-]+)/) || [])[1];
      const href = (e.match(/href="([^"]+)"/) || [])[1];
      if (!acc || !href) continue;
      if (seen.has(acc)) { hitSeen = true; continue; }
      if (!/^4\b/.test(title)) continue; // skip 4/A amendments
      fresh.push({ acc, dir: href.replace(/\/[^/]+$/, ''), accepted: tag(e, 'updated') });
      seen.add(acc);
    }
    if (hitSeen) break;
  }

  // 2. Read each new filing and keep open-market purchases (code P).
  let added = 0;
  for (const f of fresh) {
    try {
      const index = await secFetch(`${f.dir}/index.json`, { json: true });
      const doc = index.directory.item.find((i) => /\.xml$/i.test(i.name));
      if (!doc) continue;
      const xml = await secFetch(`${f.dir}/${doc.name}`);
      const owner = tag(xml, 'reportingOwner');
      const rel = tag(owner, 'reportingOwnerRelationship');
      const isTrue = (s) => /^(1|true)$/i.test(tag(rel, s));
      const role = [
        tag(rel, 'officerTitle') || (isTrue('isOfficer') ? 'Officer' : ''),
        isTrue('isDirector') ? 'Director' : '',
        isTrue('isTenPercentOwner') ? '10% owner' : '',
      ].filter(Boolean).join(', ');
      const buys = tags(xml, 'nonDerivativeTransaction')
        .filter((t) => tag(t, 'transactionCode') === 'P')
        .map((t) => ({ shares: num(val(t, 'transactionShares')) || 0, price: num(val(t, 'transactionPricePerShare')) || 0, date: val(t, 'transactionDate') }));
      const shares = buys.reduce((s, b) => s + b.shares, 0);
      const value = buys.reduce((s, b) => s + b.shares * b.price, 0);
      if (!buys.length || value < MIN_BUY) continue;
      const ticker = tag(xml, 'issuerTradingSymbol').toUpperCase();
      state.buys.push({
        acc: f.acc, accepted: f.accepted, tradeDate: buys.at(-1).date,
        issuer: tag(xml, 'issuerName'), ticker: ticker && !/^(N\/A|NONE)$/.test(ticker) ? ticker : '',
        insider: tag(owner, 'rptOwnerName'), role,
        // Executives and directors are the real "insider" signal; a fund that
        // merely owns 10% is not.
        exec: isTrue('isOfficer') || isTrue('isDirector') || !!tag(rel, 'officerTitle'),
        shares, value, avgPrice: shares ? value / shares : null,
        url: `${f.dir}/`,
      });
      added++;
    } catch (err) {
      console.warn(`  ! insider ${f.acc}: ${err.message}`);
    }
  }

  // 3. Keep the last 30 days, then group buys of the same company.
  const cutoff = new Date(Date.now() - INSIDER_DAYS * 864e5).toISOString();
  state.buys = state.buys.filter((b) => (b.accepted || '') >= cutoff).sort((a, b) => b.accepted.localeCompare(a.accepted));
  state.seen = [...seen].slice(-5000);
  await mkdir(cacheDir, { recursive: true });
  await writeFile(stateFile, JSON.stringify(state));

  const groups = new Map();
  for (const b of state.buys) {
    if (b.exec === false) continue;
    const key = b.ticker || b.issuer;
    const g = groups.get(key) || { ticker: b.ticker, issuer: b.issuer, insiders: new Set(), value: 0, buys: [], last: b.accepted };
    g.insiders.add(b.insider);
    g.value += b.value;
    g.buys.push(b);
    groups.set(key, g);
  }
  const clusters = [...groups.values()]
    .filter((g) => g.insiders.size >= 2)
    .map((g) => ({ ticker: g.ticker, issuer: g.issuer, insiders: g.insiders.size, value: g.value, last: g.last, buys: g.buys }))
    .sort((a, b) => b.insiders - a.insiders || b.value - a.value);

  await writeFile(path.join(outDir, 'insiders.json'), JSON.stringify({
    generatedAt: new Date().toISOString(), days: INSIDER_DAYS, minBuy: MIN_BUY, clusters, buys: state.buys,
  }));
  return { added, total: state.buys.length, clusters: clusters.length };
}

export async function fetchEarnings({ outDir, days = 21, minMarketCap = 2e9 }) {
  const out = {};
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
    Accept: 'application/json',
  };
  let ok = 0;
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() + i * 864e5);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const date = d.toISOString().slice(0, 10);
    try {
      const res = await fetch(`https://api.nasdaq.com/api/calendar/earnings?date=${date}`, { headers, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = (await res.json())?.data?.rows || [];
      out[date] = rows
        .map((r) => ({
          symbol: r.symbol, name: r.name,
          time: r.time === 'time-pre-market' ? 'before open' : r.time === 'time-after-hours' ? 'after close' : 'time not set',
          marketCap: Number(String(r.marketCap || '').replace(/[$,]/g, '')) || null,
          epsForecast: r.epsForecast || null,
        }))
        .filter((r) => !r.marketCap || r.marketCap >= minMarketCap);
      ok++;
    } catch (err) {
      console.warn(`  ! earnings ${date}: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!ok) {
    // Keep the previous calendar if Nasdaq couldn't be reached this time.
    return { ok: false };
  }
  await writeFile(path.join(outDir, 'earnings.json'), JSON.stringify({ generatedAt: new Date().toISOString(), days: out }));
  return { ok: true, dates: Object.keys(out).length };
}
