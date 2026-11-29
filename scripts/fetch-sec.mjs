// Downloads the latest public SEC filings for every fund in funds.json and
// writes the JSON files the website reads (public/data/...).
//
// Run it with:  npm run fetch
//
// The SEC asks every program that reads its data to say who it is, with a
// contact email. Set yours in the SEC_CONTACT_EMAIL environment variable
// (or as a repository variable on GitHub - see README.md).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchInsiders, fetchEarnings } from './extras.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data');
const CACHE = path.join(ROOT, '.cache');

const CONTACT = process.env.SEC_CONTACT_EMAIL || 'app-ticker-user@example.com';
const USER_AGENT = process.env.SEC_USER_AGENT || `app-ticker ${CONTACT}`;

const LOOKBACK_DAYS = 365; // how far back the live feed goes
const MAX_PER_FUND = 60; // most recent filings per fund to read in detail
const TOP_N = 100; // rows kept in each 13F list

const FORM4 = new Set(['4', '4/A']);
const STAKE = new Set([
  'SCHEDULE 13D', 'SCHEDULE 13D/A', 'SCHEDULE 13G', 'SCHEDULE 13G/A',
  'SC 13D', 'SC 13D/A', 'SC 13G', 'SC 13G/A',
]);
const F13 = new Set(['13F-HR', '13F-HR/A']);

// ---------------------------------------------------------------- network

let lastRequest = 0;
async function secFetch(url, { json = false } = {}) {
  for (let attempt = 1; ; attempt++) {
    // The SEC allows 10 requests a second; stay well under it.
    const wait = lastRequest + 130 - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'gzip, deflate' } });
    } catch (err) {
      if (attempt >= 4) throw err;
      await sleep(1000 * attempt);
      continue;
    }
    if (res.ok) return json ? res.json() : res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await sleep(2000 * attempt);
      continue;
    }
    const hint = res.status === 403 ? ' (the SEC refused the request; set SEC_CONTACT_EMAIL to your email)' : '';
    throw new Error(`HTTP ${res.status} for ${url}${hint}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cached(name, make) {
  const file = path.join(CACHE, name);
  if (existsSync(file)) {
    try { return JSON.parse(await readFile(file, 'utf8')); } catch { /* re-create */ }
  }
  const value = await make();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value));
  return value;
}

// ---------------------------------------------------------------- xml helpers

const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
  .trim();

// Text of the first <tag> (any namespace prefix), or ''.
function tag(xml, name) {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`));
  return m ? decode(m[1]) : '';
}
function tags(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'g');
  return [...xml.matchAll(re)].map((m) => m[1]);
}
// Form 4 wraps most values as <x><value>..</value></x>.
const val = (xml, name) => {
  const inner = tags(xml, name)[0];
  return inner === undefined ? '' : (tag(inner, 'value') || decode(inner.replace(/<[^>]+>/g, '')));
};
const num = (s) => {
  const n = parseFloat(String(s).replace(/[,$\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

// ---------------------------------------------------------------- filings

const archiveDir = (cik, acc) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc.replace(/-/g, '')}`;
// "xslF345X06/form4.xml" is a styled view; the raw XML is "form4.xml".
const rawDoc = (doc) => doc.replace(/^xsl[^/]*\//, '');

const TX_CODES = {
  P: 'Bought', S: 'Sold', A: 'Received (award)', D: 'Gave back to company', F: 'Paid tax with shares',
  M: 'Exercised option', C: 'Converted', G: 'Gift', J: 'Other', X: 'Exercised option', W: 'Inherited',
};

async function parseForm4(cik, acc, doc) {
  const xml = await secFetch(`${archiveDir(cik, acc)}/${rawDoc(doc)}`);
  const issuer = tag(xml, 'issuerName');
  const ticker = tag(xml, 'issuerTradingSymbol');
  const txs = tags(xml, 'nonDerivativeTransaction').map((t) => ({
    date: val(t, 'transactionDate'),
    code: tag(t, 'transactionCode'),
    shares: num(val(t, 'transactionShares')),
    price: num(val(t, 'transactionPricePerShare')),
    dir: val(t, 'transactionAcquiredDisposedCode'),
    after: num(val(t, 'sharesOwnedFollowingTransaction')),
  }));
  const bought = txs.filter((t) => t.dir === 'A').reduce((s, t) => s + (t.shares || 0), 0);
  const sold = txs.filter((t) => t.dir === 'D').reduce((s, t) => s + (t.shares || 0), 0);
  const valueOf = (dir) => txs.filter((t) => t.dir === dir && t.price).reduce((s, t) => s + t.shares * t.price, 0);
  const last = txs.at(-1);
  const action = bought && sold ? 'mixed' : bought ? 'buy' : sold ? 'sell' : 'other';
  const codes = [...new Set(txs.map((t) => TX_CODES[t.code] || t.code).filter(Boolean))];
  const owners = tags(xml, 'rptOwnerCik').map((c) => String(Number(decode(c))));
  return {
    owners, issuer, ticker: ticker && ticker !== 'N/A' && ticker.toUpperCase() !== 'NONE' ? ticker : '',
    action, bought, sold, boughtValue: valueOf('A'), soldValue: valueOf('D'),
    sharesAfter: last?.after ?? null, tradeDate: last?.date || '', codes,
    transactions: txs.slice(0, 20),
  };
}

async function parseStake(cik, acc, doc) {
  if (!/\.xml$/i.test(doc)) return { issuer: '' }; // pre-2025 filings are plain text
  const xml = await secFetch(`${archiveDir(cik, acc)}/${rawDoc(doc)}`);
  const pcts = [...tags(xml, 'percentOfClass'), ...tags(xml, 'classPercent')].map((s) => num(decode(s))).filter((n) => n !== null && n <= 100);
  const owned = [...tags(xml, 'aggregateAmountOwned'), ...tags(xml, 'reportingPersonBeneficiallyOwnedAggregateNumberOfShares')]
    .map((s) => num(decode(s))).filter((n) => n !== null);
  const event = tag(xml, 'dateOfEvent') || tag(xml, 'eventDateRequiresFilingThisStatement');
  return {
    issuer: tag(xml, 'issuerName'),
    issuerCik: String(Number(tag(xml, 'issuerCIK')) || ''),
    percent: pcts.length ? Math.max(...pcts) : null,
    shares: owned.length ? Math.max(...owned) : null,
    eventDate: toIsoDate(event),
  };
}

function toIsoDate(s) {
  const m = String(s).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[1]}-${m[2]}` : s || '';
}

// Reads a 13F information table and merges rows for the same security.
async function parse13F(cik, acc) {
  return cached(`13f/${acc}.json`, async () => {
    const index = await secFetch(`${archiveDir(cik, acc)}/index.json`, { json: true });
    const xmls = index.directory.item.filter((i) => /\.xml$/i.test(i.name) && !/primary_doc/i.test(i.name));
    if (!xmls.length) return { positions: [] };
    xmls.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));
    const xml = await secFetch(`${archiveDir(cik, acc)}/${xmls[0].name}`);
    const map = new Map();
    for (const row of tags(xml, 'infoTable')) {
      const cusip = tag(row, 'cusip').toUpperCase();
      const putCall = tag(row, 'putCall');
      const key = `${cusip}|${putCall}`;
      const p = map.get(key) || {
        name: tag(row, 'nameOfIssuer'), cls: tag(row, 'titleOfClass'), cusip, putCall, value: 0, shares: 0,
      };
      p.value += num(tag(row, 'value')) || 0;
      p.shares += num(tag(row, 'sshPrnamt')) || 0;
      map.set(key, p);
    }
    // Compact arrays keep the cache small: [name, class, cusip, putCall, value, shares]
    return { positions: [...map.values()].map((p) => [p.name, p.cls, p.cusip, p.putCall, p.value, p.shares]) };
  });
}

function diff13F(curRows, prevRows) {
  const toMap = (rows) => new Map(rows.map((r) => [`${r[2]}|${r[3]}`, { name: r[0], cls: r[1], cusip: r[2], putCall: r[3], value: r[4], shares: r[5] }]));
  const cur = toMap(curRows);
  const prev = toMap(prevRows || []);
  const out = { new: [], increased: [], decreased: [], closed: [] };
  for (const [k, c] of cur) {
    const p = prev.get(k);
    if (!prev.size) continue;
    if (!p) out.new.push({ ...c, change: c.shares });
    else if (c.shares > p.shares) out.increased.push({ ...c, change: c.shares - p.shares, pct: p.shares ? (c.shares - p.shares) / p.shares : null });
    else if (c.shares < p.shares) out.decreased.push({ ...c, change: c.shares - p.shares, pct: p.shares ? (c.shares - p.shares) / p.shares : null });
  }
  for (const [k, p] of prev) if (!cur.has(k)) out.closed.push({ ...p, change: -p.shares, value: 0, prevValue: p.value });
  const byValue = (a, b) => (b.value || b.prevValue || 0) - (a.value || a.prevValue || 0);
  for (const list of Object.values(out)) list.sort(byValue);
  return out;
}

// ---------------------------------------------------------------- main

async function processFund(fund) {
  const cik10 = fund.cik.padStart(10, '0');
  const sub = await secFetch(`https://data.sec.gov/submissions/CIK${cik10}.json`, { json: true });
  const r = sub.filings.recent;
  const cutoff = new Date(Date.now() - LOOKBACK_DAYS * 864e5).toISOString().slice(0, 10);

  const all = r.form.map((form, i) => ({
    form, filed: r.filingDate[i], accepted: r.acceptanceDateTime[i], acc: r.accessionNumber[i],
    doc: r.primaryDocument[i], period: r.reportDate[i],
  }));

  // ---- 13F: latest two quarterly reports, compared
  const thirteenFs = all.filter((f) => f.form === '13F-HR');
  let holdings = null;
  const feed = [];
  if (thirteenFs.length) {
    const [latest, previous] = thirteenFs;
    const cur = await parse13F(fund.cik, latest.acc);
    const prev = previous ? await parse13F(fund.cik, previous.acc) : null;
    const changes = diff13F(cur.positions, prev?.positions);
    const total = cur.positions.reduce((s, p) => s + p[4], 0);
    const top = [...cur.positions].sort((a, b) => b[4] - a[4]).slice(0, TOP_N)
      .map((p) => ({ name: p[0], cls: p[1], cusip: p[2], putCall: p[3], value: p[4], shares: p[5], weight: total ? p[4] / total : 0 }));
    holdings = {
      period: latest.period, filed: latest.filed, url: `${archiveDir(fund.cik, latest.acc)}/`,
      previousPeriod: previous?.period || null,
      totalValue: total, positions: cur.positions.length,
      counts: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.length])),
      top,
      changes: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.slice(0, TOP_N)])),
    };
  }

  // ---- feed of recent filings
  const recent = all
    .filter((f) => f.filed >= cutoff && (FORM4.has(f.form) || STAKE.has(f.form) || F13.has(f.form)))
    .slice(0, MAX_PER_FUND);

  for (const f of recent) {
    const base = {
      id: f.acc, fundId: fund.id, fund: fund.name, form: f.form, filed: f.filed, accepted: f.accepted,
      url: `${archiveDir(fund.cik, f.acc)}/${f.doc}`,
    };
    try {
      if (FORM4.has(f.form)) {
        const d = await cached(`filings/${f.acc}.json`, () => parseForm4(fund.cik, f.acc, f.doc));
        // Skip filings where the fund is the company being traded, not the trader
        // (e.g. Buffett's own Berkshire shares).
        if (d.owners && !d.owners.includes(String(Number(fund.cik)))) continue;
        feed.push({ ...base, kind: 'trade', ...d });
      } else if (STAKE.has(f.form)) {
        const d = await cached(`filings/${f.acc}.json`, () => parseStake(fund.cik, f.acc, f.doc));
        if (d.issuerCik && d.issuerCik === String(Number(fund.cik))) continue;
        feed.push({ ...base, kind: 'stake', ...d });
      } else if (F13.has(f.form)) {
        const isLatest = holdings && f.period === holdings.period && f.form === '13F-HR';
        feed.push({
          ...base, kind: 'portfolio', period: f.period, amendment: f.form.endsWith('/A'),
          ...(isLatest ? { totalValue: holdings.totalValue, positions: holdings.positions, counts: holdings.counts } : {}),
        });
      }
    } catch (err) {
      console.warn(`  ! ${fund.name} ${f.form} ${f.acc}: ${err.message}`);
      feed.push({ ...base, kind: FORM4.has(f.form) ? 'trade' : STAKE.has(f.form) ? 'stake' : 'portfolio', error: true });
    }
  }

  return { holdings, feed, secName: sub.name };
}

async function main() {
  const funds = JSON.parse(await readFile(path.join(ROOT, 'funds.json'), 'utf8'));
  await mkdir(path.join(OUT, 'funds'), { recursive: true });

  const feed = [];
  const summary = [];
  let failures = 0;
  for (const fund of funds) {
    process.stdout.write(`- ${fund.name} ... `);
    try {
      const { holdings, feed: items, secName } = await processFund(fund);
      feed.push(...items);
      await writeFile(path.join(OUT, 'funds', `${fund.id}.json`), JSON.stringify({ ...fund, secName, holdings }));
      summary.push({
        ...fund, secName,
        lastFiling: items[0]?.filed || null,
        holdings: holdings && {
          period: holdings.period, totalValue: holdings.totalValue, positions: holdings.positions, counts: holdings.counts,
          top: holdings.top.slice(0, 3).map((t) => t.name),
        },
      });
      console.log(`${items.length} filings${holdings ? `, 13F for ${holdings.period}` : ''}`);
    } catch (err) {
      failures++;
      console.log(`FAILED: ${err.message}`);
      summary.push({ ...fund, error: err.message });
    }
  }

  process.stdout.write('- Insider buying (all companies) ... ');
  try {
    const r = await fetchInsiders({ secFetch, tag, tags, val, num, decode, cacheDir: CACHE, outDir: OUT });
    console.log(`${r.added} new purchases, ${r.total} in the last 30 days, ${r.clusters} companies with 2+ insiders buying`);
  } catch (err) {
    console.log(`FAILED: ${err.message}`);
  }

  process.stdout.write('- Earnings calendar ... ');
  try {
    const r = await fetchEarnings({ outDir: OUT });
    console.log(r.ok ? `${r.dates} trading days` : 'could not reach Nasdaq, skipped');
  } catch (err) {
    console.log(`FAILED: ${err.message}`);
  }

  feed.sort((a, b) => (b.accepted || b.filed).localeCompare(a.accepted || a.filed));
  const generatedAt = new Date().toISOString();
  await writeFile(path.join(OUT, 'feed.json'), JSON.stringify({ generatedAt, items: feed }));
  await writeFile(path.join(OUT, 'funds.json'), JSON.stringify({ generatedAt, funds: summary }));
  console.log(`\nDone: ${feed.length} filings written to public/data/`);
  if (failures === funds.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
