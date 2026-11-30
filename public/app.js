// App Ticker - front end. Reads the JSON files made by scripts/fetch-sec.mjs.
(() => {
  'use strict';

  const REFRESH_MS = 5 * 60 * 1000; // re-check for new data every 5 minutes
  const PAGE = 50; // feed rows shown before "Show more"
  const app = document.getElementById('app');
  const statusEl = document.getElementById('status');

  const state = {
    feed: null,
    funds: null,
    fundDetail: {},
    insiders: null,
    filter: { fund: 'all', kind: 'all' },
    fundStyle: 'all',
    fundTab: 'new',
    limit: PAGE,
    lastSeen: store('lastSeen') || null, // newest filing time on the previous visit
  };

  // ------------------------------------------------------------ helpers

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem('appTicker.' + key));
      localStorage.setItem('appTicker.' + key, JSON.stringify(value));
    } catch { return null; }
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const nf = new Intl.NumberFormat('en-US');
  const fmtNum = (n) => (n == null ? '—' : nf.format(Math.round(n)));
  function fmtShort(n) {
    if (n == null) return '—';
    const a = Math.abs(n);
    if (a >= 1e12) return (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return (n / 1e9).toFixed(1) + 'B';
    if (a >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  }
  const fmtMoney = (n) => (n == null ? '—' : '$' + fmtShort(n));
  const fmtPct = (n, digits = 1) => (n == null ? '—' : (n * 100).toFixed(digits) + '%');
  const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const plainDate = (ymd) => new Date(ymd + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  function quarterName(period) {
    if (!period) return '';
    const [y, m] = period.split('-').map(Number);
    return `Q${Math.ceil(m / 3)} ${y}`;
  }

  function timeAgo(iso) {
    const t = new Date(iso).getTime();
    if (!t) return '';
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hr ago`;
    const d = Math.round(h / 24);
    if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
    return new Date(t).toLocaleDateString();
  }

  function dayLabel(iso) {
    const d = new Date(iso);
    const today = new Date();
    const yest = new Date(Date.now() - 864e5);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yest.toDateString()) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  }

  const titleCase = (s) => String(s || '').toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\b(Inc|Corp|Co|Ltd|Plc|Llc|Lp|Sa|Nv|Ag|Etf|Adr|Spdr|Reit)\b\.?/g, (w) => w.toUpperCase().replace('LTD', 'Ltd').replace('CORP', 'Corp').replace('INC', 'Inc'))
    .replace(/\/(De|Ny|Md|New)\/?$/i, '').trim();

  async function getJSON(url) {
    const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${res.status} loading ${url}`);
    return res.json();
  }

  // ------------------------------------------------------------ icons

  const IC = {
    up: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
    down: '<path d="M7 7l10 10"/><path d="M17 8v9H8"/>',
    stake: '<path d="M21.2 15.9A10 10 0 1 1 8 2.8"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
    port: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    building: '<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    dollar: '<path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    wallet: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
    pie: '<path d="M21.2 15.9A10 10 0 1 1 8 2.8"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
    trend: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
    trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.7V17c0 .6-.5 1-1 1.2-1.2.5-2 2-2 3.8"/><path d="M14 14.7V17c0 .6.5 1 1 1.2 1.2.5 2 2 2 3.8"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  };
  const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${IC[n] || ''}</svg>`;

  function initials(name) {
    const words = String(name || '').replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !/^(the|of|and|management|group|capital|associates|lp|llc|inc)$/i.test(w));
    if (!words.length) return '?';
    return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
  }
  const fundAv = (f, size = '') => `<span class="av ${size}" data-style="${esc(f?.style || '')}" aria-hidden="true">${esc(initials(f?.name))}</span>`;
  const fundById = (id) => state.funds?.funds.find((f) => f.id === id);
  const tickerAv = (ticker, name) => `<span class="ticker-av" aria-hidden="true">${ticker || name ? esc((ticker || initials(name)).slice(0, 4)) : icon('port')}</span>`;

  // ------------------------------------------------------------ tooltip

  const tipEl = document.getElementById('tip');
  function tipHTML(title, rows = []) {
    return `<div class="tt">${esc(title)}</div>${rows.map(([label, color, value]) =>
      `<div class="tr"><span>${color ? `<i class="sw" style="background:${color}"></i>` : ''}${esc(label)}</span><b>${esc(value)}</b></div>`).join('')}`;
  }
  const tipAttr = (title, rows) => `data-tip="${esc(tipHTML(title, rows))}"`;
  function placeTip(e) {
    const pad = 14;
    const r = tipEl.getBoundingClientRect();
    let x = e.clientX + pad, y = e.clientY + pad;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - pad;
    tipEl.style.left = Math.max(8, x) + 'px';
    tipEl.style.top = Math.max(8, y) + 'px';
  }
  function showTip(html, e) { tipEl.innerHTML = html; tipEl.classList.add('on'); placeTip(e); }
  function hideTip() { tipEl.classList.remove('on'); }
  document.addEventListener('pointerover', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (t) showTip(t.dataset.tip, e); else hideTip();
  });
  document.addEventListener('pointermove', (e) => { if (tipEl.classList.contains('on') && e.target.closest?.('[data-tip]')) placeTip(e); });
  document.addEventListener('scroll', hideTip, { passive: true });

  // ------------------------------------------------------------ chart building blocks

  function niceMax(n) {
    if (!(n > 0)) return 1;
    const p = 10 ** Math.floor(Math.log10(n));
    const m = n / p;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  }

  // Stacked column chart. buckets: [{label, tipTitle, v: {key: n}}], series: [{key, label, color}]
  function colChart(buckets, series) {
    const totals = buckets.map((b) => series.reduce((s, x) => s + (b.v[x.key] || 0), 0));
    const top = niceMax(Math.max(...totals, 1));
    const ticks = Number.isInteger(top / 2) ? [0, top / 2, top] : [0, top];
    const grid = ticks.map((t) => `<div class="gl" style="bottom:${(t / top) * 100}%"><span>${fmtNum(t)}</span></div>`).join('');
    const cols = buckets.map((b, i) => {
      const segs = series.filter((s) => b.v[s.key]).map((s) => `<div class="seg-b" style="flex:${b.v[s.key]} 0 0;background:${s.color}"></div>`).join('');
      const tip = tipAttr(b.tipTitle, [...series.map((s) => [s.label, s.color, fmtNum(b.v[s.key] || 0)]), ['Total', '', fmtNum(totals[i])]]);
      return `<div class="col" ${tip}><div class="stackcol" style="height:${(totals[i] / top) * 100}%">${segs}</div></div>`;
    }).join('');
    const mid = buckets[Math.floor(buckets.length / 2)];
    return `<div class="colchart" role="img" aria-label="Filings per week">${grid}<div class="bars">${cols}</div></div>
      <div class="xaxis"><span>${esc(buckets[0]?.label)}</span><span>${esc(mid?.label)}</span><span>${esc(buckets.at(-1)?.label)}</span></div>`;
  }

  // Horizontal bars, one series. rows: [{label, value, display, href, tip}]
  function hbars(rows, color = 'var(--s1)') {
    const max = Math.max(...rows.map((r) => r.value), 1);
    return `<div class="hbars">${rows.map((r) => {
      const tag = r.href ? 'a' : 'div';
      return `<${tag} class="hbar"${r.href ? ` href="${esc(r.href)}"` : ''} ${r.tip || ''}>
        <span class="lbl">${esc(r.label)}</span>
        <span class="trk"><span class="fill" style="display:block;width:${Math.max((r.value / max) * 100, 0.5)}%;background:${color}"></span></span>
        <span class="val">${esc(r.display)}</span></${tag}>`;
    }).join('')}</div>`;
  }

  // One whole split into parts. parts: [{label, value, color}]
  function segbar(parts, title, thin = false) {
    const total = parts.reduce((s, p) => s + (p.value || 0), 0);
    if (!total) return `<div class="segbar${thin ? ' thin' : ''}"></div>`;
    const tip = tipAttr(title, parts.map((p) => [p.label, p.color, `${fmtNum(p.value)} (${fmtPct(p.value / total, 0)})`]));
    return `<div class="segbar${thin ? ' thin' : ''}" ${tip} role="img" aria-label="${esc(title)}">${parts.filter((p) => p.value).map((p) => `<span style="flex:${p.value} 0 0;background:${p.color}"></span>`).join('')}</div>`;
  }

  // Donut. slices: [{label, value, color}]
  function donut(slices, centerBig, centerSmall) {
    const total = slices.reduce((s, x) => s + x.value, 0) || 1;
    const r = 62, C = 2 * Math.PI * r, gap = 2;
    let acc = 0;
    const arcs = slices.map((s) => {
      const len = (s.value / total) * C;
      const dash = Math.max(len - gap, 0.5);
      const el = `<circle cx="80" cy="80" r="${r}" fill="none" stroke="${s.color}" stroke-width="22" stroke-dasharray="${dash.toFixed(2)} ${(C - dash).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}" ${tipAttr(s.label, [['Share', s.color, fmtPct(s.value / total)], ...(s.extra || [])])}/>`;
      acc += len;
      return el;
    }).join('');
    return `<div class="donut"><svg viewBox="0 0 160 160" role="img" aria-label="Holdings breakdown">${arcs}</svg><div class="center"><div><b class="num">${esc(centerBig)}</b><small>${esc(centerSmall)}</small></div></div></div>`;
  }

  const kpi = (label, ic, value, sub = '', valueCls = '') =>
    `<div class="kpi"><div class="k">${icon(ic)}${label}</div><div class="v num ${valueCls}">${value}</div><div class="s">${sub}</div></div>`;

  function delta(cur, prev, suffix = '') {
    if (!prev) return '';
    const d = (cur - prev) / prev;
    if (!isFinite(d) || Math.abs(d) < 0.005) return `<span class="delta">no change${suffix}</span>`;
    return `<span class="delta ${d > 0 ? 'pos' : 'neg'}">${icon(d > 0 ? 'up' : 'down')}${Math.abs(d * 100).toFixed(0)}%</span>${suffix}`;
  }

  // ------------------------------------------------------------ data

  async function loadAll() {
    const [feed, funds] = await Promise.all([getJSON('data/feed.json'), getJSON('data/funds.json')]);
    const hadData = !!state.feed;
    const prevTop = state.feed?.items[0]?.id;
    state.feed = feed;
    state.funds = funds;
    updateStatus();
    if (hadData && feed.items[0]?.id !== prevTop) notifyNew(feed.items[0]);
  }

  async function loadFund(id) {
    if (!state.fundDetail[id]) state.fundDetail[id] = await getJSON(`data/funds/${id}.json`);
    return state.fundDetail[id];
  }

  async function loadInsiders() {
    if (!state.insiders) state.insiders = await getJSON('data/insiders.json');
    return state.insiders;
  }

  function updateStatus() {
    if (!state.feed) return;
    const at = state.feed.generatedAt;
    const old = Date.now() - new Date(at).getTime() > 2 * 60 * 60 * 1000;
    statusEl.innerHTML = `${old ? 'Data delayed' : 'Live'} <span class="long muted" style="font-weight:500">· ${esc(timeAgo(at))}</span>`;
    statusEl.classList.toggle('stale', old);
  }

  function notifyNew(item) {
    try {
      if (!item || !('Notification' in window) || Notification.permission !== 'granted') return;
      const d = describe(item);
      new Notification(`${item.fund}: ${d.badge[0]}`, { body: d.title.replace(/<[^>]+>/g, '') });
    } catch { /* notifications unavailable */ }
  }

  // ------------------------------------------------------------ describing filings

  const KIND = {
    stake: { label: 'Big stakes', long: 'Big stakes (13D/G)', color: 'var(--s1)' },
    portfolio: { label: 'Portfolios', long: 'Portfolios (13F)', color: 'var(--s2)' },
    trade: { label: 'Trades', long: 'Trades (Form 4)', color: 'var(--s3)' },
  };

  function companyName(item) {
    const name = titleCase(item.issuer) || 'a company';
    return `<strong>${esc(name)}</strong>${item.ticker ? ` <span class="muted">${esc(item.ticker)}</span>` : ''}`;
  }

  // Returns {badge: [label, class, icon], title, sub}. The title doesn't repeat the fund name.
  function describe(item) {
    if (item.error) {
      return { badge: ['Filing', 'b-other', 'file'], title: `Filed a ${esc(item.form)}`, sub: 'Details could not be read. Open it on the SEC site.' };
    }
    if (item.kind === 'trade') {
      const date = item.tradeDate ? `Traded ${plainDate(item.tradeDate)}` : 'Trade';
      const after = item.sharesAfter != null ? ` · now holds ${fmtNum(item.sharesAfter)} shares` : '';
      if (item.action === 'buy') {
        const v = item.boughtValue ? ` <span class="muted">·</span> <span class="pos num">~${fmtMoney(item.boughtValue)}</span>` : '';
        return { badge: ['Bought', 'b-buy', 'up'], title: `Bought <span class="num">${fmtNum(item.bought)}</span> shares of ${companyName(item)}${v}`, sub: `${date}${after}` };
      }
      if (item.action === 'sell') {
        const v = item.soldValue ? ` <span class="muted">·</span> <span class="neg num">~${fmtMoney(item.soldValue)}</span>` : '';
        return { badge: ['Sold', 'b-sell', 'down'], title: `Sold <span class="num">${fmtNum(item.sold)}</span> shares of ${companyName(item)}${v}`, sub: `${date}${after}` };
      }
      const what = item.codes?.length ? item.codes.join(', ') : 'Ownership update';
      return { badge: ['Trade', 'b-other', 'file'], title: `Reported a change in ${companyName(item)}`, sub: `${esc(what)} · ${date}${after}` };
    }
    if (item.kind === 'stake') {
      const amended = /\/A$/.test(item.form);
      const activist = /13D/.test(item.form);
      const pct = item.percent != null ? `${item.percent}%` : 'a 5%+ stake';
      const shares = item.shares ? ` <span class="muted">·</span> <span class="num">${fmtShort(item.shares)}</span> shares` : '';
      const verb = amended ? 'Now owns' : 'Disclosed owning';
      const type = activist ? 'Activist stake: plans to influence the company' : 'Passive stake';
      const below = amended && item.percent != null && item.percent < 5 ? ' · dropped below 5%, no longer has to report' : '';
      const ev = item.eventDate ? ` · as of ${plainDate(item.eventDate)}` : '';
      return {
        badge: [amended ? 'Stake update' : activist ? 'Activist stake' : 'New stake', activist ? 'b-warn' : 'b-stake', 'stake'],
        title: item.issuer ? `${verb} <span class="num" style="font-weight:600">${esc(pct)}</span> of ${companyName(item)}${shares}` : `Filed a ${esc(item.form)}`,
        sub: `${type}${below}${ev}`,
      };
    }
    // portfolio (13F)
    const q = quarterName(item.period);
    if (item.totalValue != null) {
      const c = item.counts || {};
      return {
        badge: ['Portfolio', 'b-port', 'port'],
        title: `Reported its ${esc(q)} portfolio: <span class="num" style="font-weight:600">${fmtNum(item.positions)}</span> positions worth <span class="num" style="font-weight:600">${fmtMoney(item.totalValue)}</span>`,
        sub: `<span class="pos">${fmtNum(c.new)} new</span> · ${fmtNum(c.increased)} added to · ${fmtNum(c.decreased)} trimmed · <span class="neg">${fmtNum(c.closed)} sold out</span> · <a href="#/fund/${esc(item.fundId)}">See the changes</a>`,
      };
    }
    return { badge: ['Portfolio', 'b-port', 'port'], title: `${item.amendment ? 'Corrected' : 'Reported'} its ${esc(q)} portfolio`, sub: item.amendment ? 'Amendment to an earlier quarterly report' : 'Quarterly holdings report (13F)' };
  }

  function feedItem(item, { showFund = true, fresh = false } = {}) {
    const d = describe(item);
    const when = item.accepted || item.filed;
    const f = fundById(item.fundId) || { name: item.fund };
    return `<article class="item${fresh ? ' fresh' : ''}">
      ${showFund ? fundAv(f) : tickerAv(item.ticker, item.issuer)}
      <div>
        <div class="item-top">${showFund ? `<a href="#/fund/${esc(item.fundId)}" style="font-weight:600">${esc(item.fund)}</a>` : ''}<span class="badge ${d.badge[1]}">${icon(d.badge[2])}${esc(d.badge[0])}</span></div>
        <p class="item-title">${d.title}</p>
        <p class="item-sub">${d.sub}</p>
      </div>
      <div class="item-meta"><span title="${esc(new Date(when).toLocaleString())}">${esc(timeAgo(when))}</span><a class="form-link" href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.form)} ${icon('ext')}</a></div>
    </article>`;
  }

  // ------------------------------------------------------------ views

  const pageHead = (eyebrow, title, lede, actions = '') => `<header class="page-head"><div>
      ${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ''}<h1>${title}</h1>${lede ? `<p class="lede">${lede}</p>` : ''}</div>
      ${actions ? `<div class="actions">${actions}</div>` : ''}</header>`;

  function inLast(items, days, offsetDays = 0) {
    const end = Date.now() - offsetDays * 864e5;
    const start = end - days * 864e5;
    return items.filter((i) => { const t = new Date(i.accepted || i.filed).getTime(); return t > start && t <= end; });
  }

  function weeklyBuckets(items, weeks) {
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    const buckets = [];
    for (let w = weeks - 1; w >= 0; w--) {
      const from = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - w * 7);
      const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7);
      buckets.push({ from, to, label: shortDate(from), tipTitle: `Week of ${from.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`, v: {} });
    }
    for (const i of items) {
      const t = new Date(i.accepted || i.filed);
      const b = buckets.find((x) => t >= x.from && t < x.to);
      if (b) b.v[i.kind] = (b.v[i.kind] || 0) + 1;
    }
    return buckets;
  }

  function viewFeed() {
    const all = state.feed.items;
    const { fund, kind } = state.filter;
    const items = all.filter((i) => (fund === 'all' || i.fundId === fund) && (kind === 'all' || i.kind === kind));

    // headline numbers
    const last30 = inLast(all, 30), prev30 = inLast(all, 30, 30);
    const trades30 = last30.filter((i) => i.kind === 'trade');
    const buys = trades30.filter((i) => i.action === 'buy').length, sells = trades30.filter((i) => i.action === 'sell').length;
    const stakes30 = last30.filter((i) => i.kind === 'stake' && !/\/A$/.test(i.form));
    const latestQ = state.funds.funds.map((f) => f.holdings?.period).filter(Boolean).sort().at(-1);
    const filedQ = state.funds.funds.filter((f) => f.holdings?.period === latestQ).length;

    const series = ['stake', 'portfolio', 'trade'].map((k) => ({ key: k, label: KIND[k].long, color: KIND[k].color }));
    const buckets = weeklyBuckets(all, 26);

    // most active funds, last 90 days
    const counts = {};
    for (const i of inLast(all, 90)) counts[i.fundId] = (counts[i.fundId] || 0) + 1;
    const active = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 7)
      .map(([id, n]) => ({ label: fundById(id)?.name || id, value: n, display: `${n}`, href: `#/fund/${id}`, tip: tipAttr(fundById(id)?.name || id, [['Filings, last 90 days', 'var(--s1)', fmtNum(n)]]) }));

    // feed list
    let lastDay = '';
    const rows = items.slice(0, state.limit).map((item) => {
      const when = item.accepted || item.filed;
      const day = dayLabel(when);
      const header = day !== lastDay ? `<div class="day">${esc(day)}</div>` : '';
      lastDay = day;
      return header + feedItem(item, { fresh: !!(state.lastSeen && when > state.lastSeen) });
    }).join('');

    const fundOpts = state.funds.funds.map((f) => `<option value="${esc(f.id)}"${f.id === fund ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
    const kindCount = (k) => all.filter((i) => (fund === 'all' || i.fundId === fund) && (k === 'all' || i.kind === k)).length;
    const kindBtns = ['all', 'trade', 'stake', 'portfolio'].map((k) =>
      `<button data-kind="${k}" aria-pressed="${k === kind}">${k === 'all' ? 'All' : KIND[k].label} <span class="count">${fmtNum(kindCount(k))}</span></button>`).join('');
    const canNotify = 'Notification' in window && Notification.permission === 'default';

    app.innerHTML = `
      ${pageHead(`${icon('activity')}Live from SEC EDGAR`, 'Hedge fund activity', `Every new SEC filing from ${state.funds.funds.length} of the world's biggest funds, usually within minutes of it going public.`,
        canNotify ? `<button class="btn" id="notifyBtn">${icon('bell')}Alert me on new filings</button>` : '')}
      <div class="kpis">
        ${kpi('Filings, last 30 days', 'file', fmtNum(last30.length), `${delta(last30.length, prev30.length, ' vs. prior 30 days')}`)}
        ${kpi('Fund trades (Form 4)', 'trend', fmtNum(trades30.length), `<span class="pos">${buys} buy${buys === 1 ? '' : 's'}</span> · <span class="neg">${sells} sell${sells === 1 ? '' : 's'}</span> · 30 days`)}
        ${kpi('New 5%+ stakes', 'stake', fmtNum(stakes30.length), '13D / 13G filings · 30 days')}
        ${kpi('Latest 13F quarter', 'calendar', esc(quarterName(latestQ) || '—'), `${filedQ} of ${state.funds.funds.length} funds reported`)}
      </div>

      <div class="cols">
        <div class="stack">
          <section class="panel">
            <div class="panel-head"><div><h2>Filings per week</h2><div class="sub">Last 6 months, all tracked funds</div></div>
              <div class="legend">${series.map((s) => `<span><i class="sw" style="background:${s.color}"></i>${esc(s.label)}</span>`).join('')}</div></div>
            <div class="panel-body">${colChart(buckets, series)}</div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <div><h2>All filings</h2><div class="sub">Newest first · updates automatically</div></div>
              <div class="toolbar">
                <select class="select" id="fundSel" aria-label="Fund"><option value="all">All funds</option>${fundOpts}</select>
                <div class="seg" role="group" aria-label="Filing type">${kindBtns}</div>
              </div>
            </div>
            <div class="feed">${rows || `<div class="empty">${icon('inbox')}No filings match these filters.</div>`}</div>
            ${items.length > state.limit ? `<button class="more" id="moreBtn">Show more (${fmtNum(items.length - state.limit)} older)</button>` : ''}
          </section>
        </div>

        <div class="stack">
          <section class="panel">
            <div class="panel-head"><div><h2>Most active funds</h2><div class="sub">Filings in the last 90 days</div></div></div>
            <div class="panel-body">${active.length ? hbars(active) : '<div class="empty">No filings in the last 90 days.</div>'}</div>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2>Insider buying clusters</h2><div class="sub">Several executives buying the same stock</div></div><a class="link" href="#/insiders" style="font-size:13px;font-weight:500">View all</a></div>
            <div class="mini-list" id="clusterPreview"><div class="empty" style="padding:24px">Loading…</div></div>
          </section>
          <section class="callout"><span>${icon('info')}</span><p style="font-size:13px">Funds aren't required to report trades in real time. App Ticker shows each filing as soon as it's public: as fast as the law allows. <a class="link" href="#/about">Learn more</a></p></section>
        </div>
      </div>`;

    app.querySelector('#fundSel').onchange = (e) => { state.filter.fund = e.target.value; state.limit = PAGE; render(); };
    app.querySelectorAll('[data-kind]').forEach((b) => (b.onclick = () => { state.filter.kind = b.dataset.kind; state.limit = PAGE; render(); }));
    const more = app.querySelector('#moreBtn');
    if (more) more.onclick = () => { const y = scrollY; state.limit += PAGE * 2; render(); scrollTo(0, y); };
    const nb = app.querySelector('#notifyBtn');
    if (nb) nb.onclick = async () => { try { await Notification.requestPermission(); } catch {} render(); };

    loadInsiders().then((d) => {
      const el = document.getElementById('clusterPreview');
      if (!el) return;
      el.innerHTML = d.clusters.slice(0, 5).map((c) => `<a href="#/insiders">${tickerAv(c.ticker, c.issuer)}
          <div class="grow"><div>${esc(titleCase(c.issuer))}</div><div>${c.insiders} insiders · last ${esc(shortDate(c.last))}</div></div>
          <span class="num pos" style="font-weight:600">${fmtMoney(c.value)}</span></a>`).join('') || '<div class="empty" style="padding:24px">None right now.</div>';
    }).catch(() => { const el = document.getElementById('clusterPreview'); if (el) el.innerHTML = '<div class="empty" style="padding:24px">Insider data appears after the next update.</div>'; });
  }

  const STYLE_LABEL = { concentrated: 'Concentrated', quant: 'Quant', 'multi-strategy': 'Multi-strategy', macro: 'Macro' };
  const CHANGE_COLORS = { new: 'var(--pos-mark)', increased: 'var(--pos-mark-2)', decreased: 'var(--neg-mark-2)', closed: 'var(--neg-mark)' };
  const changeParts = (c) => [
    { label: 'New positions', value: c.new, color: CHANGE_COLORS.new },
    { label: 'Added to', value: c.increased, color: CHANGE_COLORS.increased },
    { label: 'Trimmed', value: c.decreased, color: CHANGE_COLORS.decreased },
    { label: 'Sold out', value: c.closed, color: CHANGE_COLORS.closed },
  ];
  const uniqueTop = (top) => [...new Set((top || []).map((n) => titleCase(typeof n === 'string' ? n : n.name)))];

  function viewFunds() {
    const funds = state.funds.funds;
    const ok = funds.filter((f) => f.holdings);
    const total = ok.reduce((s, f) => s + f.holdings.totalValue, 0);
    const positions = ok.reduce((s, f) => s + f.holdings.positions, 0);
    const conc = funds.filter((f) => f.style === 'concentrated').length;
    const latestQ = ok.map((f) => f.holdings.period).sort().at(-1);
    const styles = ['all', ...Object.keys(STYLE_LABEL).filter((s) => funds.some((f) => f.style === s))];
    const shown = funds.filter((f) => state.fundStyle === 'all' || f.style === state.fundStyle);

    const ranking = [...ok].sort((a, b) => b.holdings.totalValue - a.holdings.totalValue).map((f) => ({
      label: f.name, value: f.holdings.totalValue, display: fmtMoney(f.holdings.totalValue), href: `#/fund/${f.id}`,
      tip: tipAttr(f.name, [['13F portfolio', 'var(--s1)', fmtMoney(f.holdings.totalValue)], ['Positions', '', fmtNum(f.holdings.positions)], ['Share of total', '', fmtPct(f.holdings.totalValue / total)]]),
    }));

    const cards = shown.map((f) => {
      if (f.error) return `<div class="card"><div class="card-head">${fundAv(f)}<div><h3>${esc(f.name)}</h3><div class="who">Could not load: ${esc(f.error)}</div></div></div></div>`;
      const h = f.holdings;
      const top = uniqueTop(h?.top).slice(0, 3);
      return `<a class="card" href="#/fund/${esc(f.id)}">
        <div class="card-head">${fundAv(f)}<div><h3>${esc(f.name)}</h3><div class="who">${esc(f.manager)}</div></div><span class="arrow">${icon('right')}</span></div>
        <div class="stats">
          <div class="stat"><div class="k">Portfolio</div><div class="v">${h ? fmtMoney(h.totalValue) : '—'}</div></div>
          <div class="stat"><div class="k">Positions</div><div class="v">${h ? fmtNum(h.positions) : '—'}</div></div>
          <div class="stat"><div class="k">Quarter</div><div class="v">${h ? esc(quarterName(h.period)) : '—'}</div></div>
        </div>
        ${h?.counts ? `<div>${segbar(changeParts(h.counts), `${f.name}: changes in ${quarterName(h.period)}`, true)}
          <div class="mini-legend">${changeParts(h.counts).map((p) => `<span><i class="sw" style="background:${p.color}"></i>${fmtNum(p.value)} ${({ 'New positions': 'new', 'Added to': 'added', Trimmed: 'trimmed', 'Sold out': 'sold' })[p.label]}</span>`).join('')}</div></div>` : ''}
        <div class="top3"><span class="muted">${f.style ? `${esc(STYLE_LABEL[f.style] || f.style)} · ` : ''}Biggest holdings</span>${top.length ? `<div class="pills">${top.map((n) => `<span class="pill">${esc(n)}</span>`).join('')}</div>` : '<div>—</div>'}</div>
      </a>`;
    }).join('');

    app.innerHTML = `
      ${pageHead(`${icon('building')}Tracked funds`, 'Funds', 'The hedge funds we follow, from each one\'s latest quarterly 13F report. Open a fund to see exactly what it bought and sold.')}
      <div class="kpis">
        ${kpi('Funds tracked', 'building', fmtNum(funds.length), `${conc} concentrated · ${funds.length - conc} quant, macro or multi-strategy`)}
        ${kpi('Combined 13F value', 'dollar', fmtMoney(total), 'U.S. stocks and options reported')}
        ${kpi('Positions reported', 'layers', fmtNum(positions), 'across all funds')}
        ${kpi('Latest quarter', 'calendar', esc(quarterName(latestQ) || '—'), `${ok.filter((f) => f.holdings.period === latestQ).length} of ${funds.length} funds filed`)}
      </div>
      <section class="panel section">
        <div class="panel-head"><div><h2>Portfolio size</h2><div class="sub">Reported 13F value, ${esc(quarterName(latestQ))}</div></div></div>
        <div class="panel-body">${hbars(ranking)}</div>
      </section>
      <div class="page-head" style="margin:32px 0 16px;align-items:center">
        <h2 style="font-size:17px">All funds</h2>
        <div class="seg" role="group" aria-label="Fund style">${styles.map((s) => `<button data-style="${s}" aria-pressed="${s === state.fundStyle}">${s === 'all' ? 'All' : STYLE_LABEL[s]} <span class="count">${s === 'all' ? funds.length : funds.filter((f) => f.style === s).length}</span></button>`).join('')}</div>
      </div>
      <div class="grid">${cards}</div>
      <p class="muted" style="font-size:12.5px;margin-top:16px">Concentrated funds hold a few big, long-term bets, so their moves say more. Quant and multi-strategy funds trade thousands of positions, so single changes mean less.</p>`;

    app.querySelectorAll('[data-style]').forEach((b) => (b.onclick = () => { state.fundStyle = b.dataset.style; viewFunds(); }));
  }

  const FUND_TABS = [
    ['new', 'New buys'],
    ['increased', 'Added to'],
    ['decreased', 'Trimmed'],
    ['closed', 'Sold out'],
    ['top', 'Biggest holdings'],
  ];
  const SLICE_COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];

  async function viewFund(id) {
    const meta = fundById(id);
    if (!meta) { app.innerHTML = `<div class="empty boxed">${icon('search')}Fund not found. <a class="link" href="#/funds">See all funds</a></div>`; return; }
    app.innerHTML = `<div class="empty boxed">Loading ${esc(meta.name)}…</div>`;
    let f;
    try { f = await loadFund(id); } catch (err) { app.innerHTML = `<div class="empty boxed">${icon('alert')}Could not load this fund: ${esc(err.message)}</div>`; return; }
    if (location.hash !== `#/fund/${id}`) return; // user navigated away
    const h = f.holdings;
    const tab = state.fundTab;

    let table = `<div class="empty">${icon('inbox')}This fund has no quarterly 13F report on file.</div>`;
    let overview = '';
    if (h) {
      const rows = tab === 'top' ? h.top : h.changes[tab] || [];
      const showChange = tab !== 'top';
      const valueOf = (r) => (tab === 'closed' ? r.prevValue : r.value);
      const maxV = Math.max(...rows.map((r) => valueOf(r) || 0), 1);
      const body = rows.map((r) => {
        const opt = r.putCall ? `<span class="tag ${r.putCall.toLowerCase()}">${esc(r.putCall)}</span>` : '';
        const change = showChange ? `<td class="r num ${r.change > 0 ? 'pos' : 'neg'}">${r.change > 0 ? '+' : ''}${fmtNum(r.change)}${r.pct != null ? ` <span class="muted">(${r.pct > 0 ? '+' : ''}${fmtPct(r.pct, 0)})</span>` : ''}</td>` : '';
        const v = valueOf(r);
        const bar = tab === 'top'
          ? `<td class="r"><div class="cellbar"><span class="num">${fmtPct(r.weight)}</span><span class="trk"><i style="width:${Math.min(r.weight / (h.top[0]?.weight || 1), 1) * 100}%"></i></span></div></td>`
          : '';
        return `<tr><td class="name">${esc(titleCase(r.name))}${opt}<div class="cls">${esc(r.cls)}</div></td>${change}<td class="r num">${fmtNum(r.shares)}</td>
          <td class="r">${tab === 'top' ? `<span class="num">${fmtMoney(v)}</span>` : `<div class="cellbar"><span class="num">${fmtMoney(v)}</span><span class="trk"><i style="width:${((v || 0) / maxV) * 100}%"></i></span></div>`}</td>${bar}</tr>`;
      }).join('');
      const head = `<tr><th>Company</th>${showChange ? '<th class="r">Shares change</th>' : ''}<th class="r">${tab === 'closed' ? 'Shares sold' : 'Shares held'}</th><th class="r">${tab === 'closed' ? 'Value last quarter' : 'Value'}</th>${tab === 'top' ? '<th class="r">% of portfolio</th>' : ''}</tr>`;
      const count = tab === 'top' ? h.positions : h.counts[tab];
      table = rows.length
        ? `<div class="table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>
           <p class="note">Showing the ${rows.length} largest of ${fmtNum(count)} by value. ${h.previousPeriod ? `Compared with ${esc(quarterName(h.previousPeriod))}.` : ''} CALL and PUT rows are options bets, not shares. <a href="${esc(h.url)}" target="_blank" rel="noopener">Full filing</a></p>`
        : `<div class="empty">${icon('inbox')}Nothing in this list for this quarter.</div>`;

      // donut of top holdings (merged by name, options included)
      const top = h.top.slice(0, 8);
      const topW = top.reduce((s, r) => s + (r.weight || 0), 0);
      const slices = top.map((r, i) => ({ label: titleCase(r.name) + (r.putCall ? ` (${r.putCall})` : ''), value: r.weight || 0, color: SLICE_COLORS[i], extra: [['Value', '', fmtMoney(r.value)]] }));
      if (topW < 0.999) slices.push({ label: 'Everything else', value: 1 - topW, color: 'var(--surface-3)', extra: [['Positions', '', fmtNum(Math.max(h.positions - top.length, 0))]] });
      const legend = slices.map((s) => `<div><i class="sw" style="background:${s.color}"></i><span class="n">${esc(s.label)}</span><span class="p">${fmtPct(s.value)}</span></div>`).join('');
      const biggestNew = (h.changes.new || []).slice(0, 4);

      overview = `<div class="cols even">
        <section class="panel">
          <div class="panel-head"><div><h2>Where the money is</h2><div class="sub">Top ${top.length} holdings by value</div></div></div>
          <div class="panel-body"><div class="donut-wrap">${donut(slices, fmtPct(topW, 0), `in top ${top.length}`)}<div class="dlist">${legend}</div></div></div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><h2>What changed this quarter</h2><div class="sub">${esc(quarterName(h.period))}${h.previousPeriod ? ` vs. ${esc(quarterName(h.previousPeriod))}` : ''}</div></div></div>
          <div class="panel-body">
            ${segbar(changeParts(h.counts), `Changes in ${quarterName(h.period)}`)}
            <div class="seg-legend">${changeParts(h.counts).map((p) => `<div><span style="display:inline-flex;align-items:center;gap:6px"><i class="sw" style="background:${p.color}"></i>${esc(p.label)}</span><b>${fmtNum(p.value)}</b></div>`).join('')}</div>
          </div>
          ${biggestNew.length ? `<div class="mini-list" style="border-top:1px solid var(--border)"><div class="row" style="font-size:11.5px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;padding-top:12px;padding-bottom:4px;border:0">Biggest new buys</div>
            ${biggestNew.map((r) => `<div class="row">${tickerAv('', r.name)}<div class="grow"><div>${esc(titleCase(r.name))}${r.putCall ? `<span class="tag ${r.putCall.toLowerCase()}">${esc(r.putCall)}</span>` : ''}</div><div>${fmtNum(r.shares)} shares</div></div><span class="num" style="font-weight:600">${fmtMoney(r.value)}</span></div>`).join('')}</div>` : ''}
        </section>
      </div>`;
    }

    const recent = state.feed.items.filter((i) => i.fundId === id).slice(0, 8).map((item) => feedItem(item, { showFund: false })).join('');
    const top10 = h ? h.top.slice(0, 10).reduce((s, r) => s + (r.weight || 0), 0) : null;

    app.innerHTML = `
      <a class="back" href="#/funds">${icon('left')}All funds</a>
      <header class="page-head">
        <div class="hero">${fundAv(meta, 'lg')}<div><h1>${esc(f.name)}</h1>
          <div class="meta"><span>${esc(f.manager)}</span>${meta.style ? `<span class="tag style" style="margin:0">${esc(STYLE_LABEL[meta.style] || meta.style)}</span>` : ''}<span class="dotsep muted">${esc(f.secName || '')}</span></div></div></div>
        ${h ? `<div class="actions"><a class="btn" href="${esc(h.url)}" target="_blank" rel="noopener">${icon('file')}Full 13F filing ${icon('ext')}</a></div>` : ''}
      </header>
      ${h ? `<div class="kpis">
        ${kpi('Portfolio value', 'dollar', fmtMoney(h.totalValue), 'U.S. stocks and options')}
        ${kpi('Positions', 'layers', fmtNum(h.positions), `<span class="pos">${fmtNum(h.counts.new)} new</span> · <span class="neg">${fmtNum(h.counts.closed)} sold out</span>`)}
        ${kpi('Top 10 holdings', 'pie', fmtPct(top10, 0), 'of the whole portfolio')}
        ${kpi('Quarter', 'calendar', esc(quarterName(h.period)), `Filed ${esc(plainDate(h.filed))}`)}
      </div>` : ''}
      ${overview}
      <section class="panel section">
        <div class="panel-head"><div><h2>Holdings</h2><div class="sub">${h ? `From the ${esc(quarterName(h.period))} 13F` : ''}</div></div>
          ${h ? `<div class="seg" role="group" aria-label="List">${FUND_TABS.map(([k, label]) => `<button data-tab="${k}" aria-pressed="${k === tab}">${label}${k !== 'top' && h.counts[k] != null ? ` <span class="count">${fmtNum(h.counts[k])}</span>` : ''}</button>`).join('')}</div>` : ''}
        </div>
        ${table}
      </section>
      <section class="panel section">
        <div class="panel-head"><div><h2>Recent filings</h2><div class="sub">Form 4, 13D/G and 13F from this fund</div></div></div>
        <div class="feed">${recent || `<div class="empty">${icon('inbox')}No filings in the last year.</div>`}</div>
      </section>`;

    app.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { state.fundTab = b.dataset.tab; viewFund(id); }));
  }

  async function viewInsiders() {
    app.innerHTML = '<div class="empty boxed">Loading insider buys…</div>';
    let d;
    try { d = await loadInsiders(); } catch (err) {
      app.innerHTML = `<div class="empty boxed">${icon('inbox')}No insider data yet. It appears after the next data update.<br><small>${esc(err.message)}</small></div>`;
      return;
    }
    if (location.hash !== '#/insiders') return;
    const total = d.buys.reduce((s, b) => s + (b.value || 0), 0);
    const execs = d.buys.filter((b) => b.exec !== false).length;
    const biggest = [...d.buys].sort((a, b) => b.value - a.value)[0];

    const byCo = {};
    for (const b of d.buys) {
      const k = b.ticker || b.issuer;
      (byCo[k] ||= { name: titleCase(b.issuer), ticker: b.ticker, value: 0, n: 0 });
      byCo[k].value += b.value || 0; byCo[k].n++;
    }
    const topCos = Object.values(byCo).sort((a, b) => b.value - a.value).slice(0, 10).map((c) => ({
      label: c.ticker || c.name, value: c.value, display: fmtMoney(c.value),
      tip: tipAttr(c.name, [['Bought', 'var(--pos-mark)', fmtMoney(c.value)], ['Purchases', '', fmtNum(c.n)]]),
    }));

    const clusters = d.clusters.map((c) => `<article class="cluster">
        <div class="top">${tickerAv(c.ticker, c.issuer)}<div><div class="nm">${esc(titleCase(c.issuer))}</div><div class="muted" style="font-size:12.5px">${c.ticker ? esc(c.ticker) + ' · ' : ''}last buy ${esc(shortDate(c.last))}</div></div>
          <span class="badge b-buy">${icon('users')}${c.insiders} insiders</span></div>
        <div><div class="muted" style="font-size:12px">Bought in total</div><div class="amt num pos">${fmtMoney(c.value)}</div></div>
        <div class="people">${c.buys.slice(0, 4).map((b) => `<div><span>${esc(titleCase(b.insider))} <span class="muted">· ${esc(b.role || 'insider')}</span></span><span class="num" style="font-weight:600">${fmtMoney(b.value)}</span></div>`).join('')}
          ${c.buys.length > 4 ? `<div class="muted">+${c.buys.length - 4} more</div>` : ''}</div>
      </article>`).join('');

    const maxBuy = Math.max(...d.buys.map((b) => b.value || 0), 1);
    const rows = d.buys.slice(0, 200).map((b) => `<tr>
        <td class="muted">${esc(shortDate(b.accepted))}</td>
        <td class="name"><div class="company">${tickerAv(b.ticker, b.issuer)}<div><div class="nm">${esc(titleCase(b.issuer))}</div><div class="cls">${esc(b.ticker || '')}</div></div></div></td>
        <td class="wrap"><span style="color:var(--text)">${esc(titleCase(b.insider))}</span><div class="cls" style="font-size:12px;color:var(--text-3)">${esc(b.role || '')}${b.exec === false ? ' · not a company executive' : ''}</div></td>
        <td class="r"><div class="cellbar"><span class="num pos" style="font-weight:600">${fmtMoney(b.value)}</span><span class="trk"><i style="width:${(b.value / maxBuy) * 100}%;background:var(--pos-mark)"></i></span></div></td>
        <td class="r num">${b.avgPrice ? '$' + b.avgPrice.toFixed(2) : '—'}</td>
        <td class="r"><a class="form-link" href="${esc(b.url)}" target="_blank" rel="noopener">Form 4 ${icon('ext')}</a></td>
      </tr>`).join('');

    app.innerHTML = `
      ${pageHead(`${icon('users')}All Form 4 filings`, 'Insider buys', `Executives and directors buying their own company's stock with their own money. Purchases of $${fmtShort(d.minBuy)}+ in the last ${d.days} days.`)}
      <div class="kpis">
        ${kpi('Total bought', 'dollar', fmtMoney(total), `last ${d.days} days`, 'pos')}
        ${kpi('Purchases', 'file', fmtNum(d.buys.length), `${fmtNum(execs)} by company executives`)}
        ${kpi('Buying clusters', 'users', fmtNum(d.clusters.length), '2+ insiders at one company')}
        ${kpi('Largest single buy', 'trophy', biggest ? fmtMoney(biggest.value) : '—', biggest ? esc(biggest.ticker || titleCase(biggest.issuer)) : '')}
      </div>
      <div class="callout section"><span>${icon('info')}</span><p>Insiders sell for many reasons (taxes, a new house), but they usually <strong>buy</strong> for only one: they think the stock will go up. It's a stronger sign when <strong>several</strong> insiders at the same company buy around the same time.</p></div>
      <h2 class="section-title">Several insiders buying the same company</h2>
      ${clusters ? `<div class="cluster-grid">${clusters}</div>` : `<div class="empty boxed">${icon('inbox')}None right now. This list fills in over the next few days of data.</div>`}
      <div class="cols" style="margin-top:28px">
        <section class="panel">
          <div class="panel-head"><div><h2>All recent insider purchases</h2><div class="sub">Newest first</div></div></div>
          ${rows ? `<div class="table-wrap"><table><thead><tr><th>Filed</th><th>Company</th><th>Who</th><th class="r">Bought</th><th class="r">Avg. price</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="empty">${icon('inbox')}No purchases yet.</div>`}
          <p class="note">Updated ${esc(timeAgo(d.generatedAt))}.</p>
        </section>
        <section class="panel">
          <div class="panel-head"><div><h2>Most insider money</h2><div class="sub">Top companies, last ${d.days} days</div></div></div>
          <div class="panel-body">${topCos.length ? hbars(topCos, 'var(--pos-mark)') : '<div class="empty">No purchases yet.</div>'}</div>
        </section>
      </div>`;
  }

  function viewAbout() {
    app.innerHTML = `
      ${pageHead(`${icon('info')}About the data`, 'How it works', 'App Ticker reads the official filings that big investment funds must send to the U.S. Securities and Exchange Commission (SEC).')}
      <div class="callout warn"><span>${icon('clock')}</span><p><strong>Why isn't this real-time?</strong> Funds don't publish their trades as they happen, and nobody can legally see them live. The law gives funds a few days to a few weeks to report. App Ticker shows each filing within minutes of it going public. That's as fast as anyone can get this information.</p></div>

      <h2 class="section-title">The three kinds of filing</h2>
      <div class="form-cards">
        <div class="form-card"><div class="ic b-buy">${icon('trend')}</div><h3>Form 4 · Trades</h3><div class="when">Within 2 business days of a trade</div>
          <p>Shown as <span class="badge b-buy">${icon('up')}Bought</span> or <span class="badge b-sell">${icon('down')}Sold</span>. Only required when the fund owns 10%+ of that company.</p></div>
        <div class="form-card"><div class="ic b-stake">${icon('stake')}</div><h3>13D / 13G · Big stakes</h3><div class="when">When a fund crosses 5% of a company</div>
          <p>13D means it wants to influence the company (an <span class="badge b-warn">${icon('stake')}Activist stake</span>). 13G means it's a passive investor.</p></div>
        <div class="form-card"><div class="ic b-port">${icon('port')}</div><h3>13F · Portfolios</h3><div class="when">Every quarter, up to 45 days after it ends</div>
          <p>Lists every U.S. stock and option the fund holds. App Ticker compares it with the quarter before to find new buys and sales.</p></div>
      </div>

      <h2 class="section-title">From the SEC to your screen</h2>
      <div class="steps">
        <div class="step"><b>A fund files</b><span>The fund sends its report to SEC EDGAR, where it goes public.</span></div>
        <div class="step"><b>We check every 10 minutes</b><span>App Ticker reads new filings from the ${state.funds?.funds.length || 16} funds and every insider Form 4.</span></div>
        <div class="step"><b>You see it</b><span>The feed updates on its own. Turn on alerts to get a notification.</span></div>
      </div>

      <section class="panel section prose" style="max-width:none">
        <div class="panel-head"><h2>Things to know</h2></div>
        <div class="panel-body"><ul style="margin:0">
          <li>13F reports only show what a fund held on the last day of the quarter, not every trade in between.</li>
          <li>CALL and PUT rows are options: bets that a stock will go up (call) or down (put), or hedges.</li>
          <li>Giant funds like Citadel and Millennium trade thousands of stocks, often for very short periods, so a single position may not mean much.</li>
          <li>Short sales and non-U.S. stocks aren't in 13F reports.</li>
          <li>This site is for information only and is not investment advice.</li>
        </ul></div>
      </section>`;
  }

  // ------------------------------------------------------------ theme

  const themeBtn = document.getElementById('themeBtn');
  const effectiveTheme = () => document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  function drawThemeBtn() {
    const dark = effectiveTheme() === 'dark';
    themeBtn.innerHTML = `${icon(dark ? 'sun' : 'moon')}<span>${dark ? 'Light mode' : 'Dark mode'}</span>`;
  }
  themeBtn.onclick = () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    store('theme', next);
    drawThemeBtn();
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', drawThemeBtn);
  drawThemeBtn();

  // ------------------------------------------------------------ router

  async function render() {
    hideTip();
    const hash = location.hash || '#/';
    const page = hash.startsWith('#/fund/') ? 'funds' : hash === '#/funds' ? 'funds' : hash === '#/about' ? 'about' : hash === '#/trades' ? 'trades' : hash === '#/insiders' ? 'insiders' : 'feed';
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === page));
    if (hash === '#/about') return viewAbout();
    if (hash === '#/insiders') return viewInsiders();
    if (hash === '#/trades') return window.AppTickerTrades.render(app, { esc, fmtNum, fmtMoney, fmtPct, timeAgo, getJSON, icon, kpi, tipAttr, tipHTML, showTip, hideTip, pageHead, segbar, donut, niceMax });
    if (!state.feed) return;
    if (hash.startsWith('#/fund/')) return viewFund(decodeURIComponent(hash.slice(7)));
    if (hash === '#/funds') return viewFunds();
    return viewFeed();
  }

  async function start() {
    if (!app.innerHTML.trim()) app.innerHTML = '<div class="empty boxed">Loading the latest filings…</div>';
    try {
      await loadAll();
    } catch (err) {
      statusEl.textContent = 'No data yet';
      statusEl.classList.add('stale');
      setTimeout(start, 15000); // try again shortly; the server may still be downloading
      if (['#/trades', '#/about'].includes(location.hash)) return render();
      app.innerHTML = `<div class="empty boxed">${icon('inbox')}The site just started and is downloading the latest filings from the SEC. This takes about a minute; the page will fill in by itself.</div>`;
      return;
    }
    render();
    // Remember the newest filing so next visit can mark newer ones as new.
    const newest = state.feed.items[0];
    if (newest) store('lastSeen', newest.accepted || newest.filed);
  }

  window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });
  setInterval(async () => {
    try {
      const before = state.feed?.generatedAt;
      await loadAll();
      state.insiders = null;
      if (state.feed.generatedAt !== before && !location.hash.startsWith('#/fund/') && location.hash !== '#/trades') render();
    } catch { /* keep showing what we have */ }
  }, REFRESH_MS);
  setInterval(updateStatus, 30 * 1000);
  start();
})();
