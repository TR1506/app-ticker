// App Ticker - front end. Reads the JSON files made by scripts/fetch-sec.mjs.
(() => {
  'use strict';

  const REFRESH_MS = 5 * 60 * 1000; // re-check for new data every 5 minutes
  const app = document.getElementById('app');
  const statusEl = document.getElementById('status');

  const state = {
    feed: null,
    funds: null,
    fundDetail: {},
    filter: { fund: 'all', kind: 'all' },
    fundTab: 'new',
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
    if (h < 24) return `${h} hr${h > 1 ? 's' : ''} ago`;
    const d = Math.round(h / 24);
    if (d < 30) return `${d} day${d > 1 ? 's' : ''} ago`;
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

  function updateStatus() {
    if (!state.feed) return;
    const at = state.feed.generatedAt;
    const old = Date.now() - new Date(at).getTime() > 2 * 60 * 60 * 1000;
    statusEl.textContent = `Checked SEC ${timeAgo(at)}`;
    statusEl.classList.toggle('stale', old);
  }

  function notifyNew(item) {
    try {
      if (!item || !('Notification' in window) || Notification.permission !== 'granted') return;
      new Notification(`${item.fund}: new ${item.form} filing`, { body: describe(item).title.replace(/<[^>]+>/g, '') });
    } catch { /* notifications unavailable */ }
  }

  // ------------------------------------------------------------ describing filings

  const KIND_LABEL = { trade: 'Trades', stake: 'Big stakes', portfolio: 'Portfolios' };

  function companyName(item) {
    const name = titleCase(item.issuer) || 'a company';
    return item.ticker ? `${esc(name)} <span class="muted">(${esc(item.ticker)})</span>` : esc(name);
  }

  function describe(item) {
    const fundLink = `<a href="#/fund/${esc(item.fundId)}">${esc(item.fund)}</a>`;
    if (item.error) {
      return { badge: ['Filing', 'b-other'], title: `${fundLink} filed a ${esc(item.form)}`, sub: 'Details could not be read. Open it on the SEC site.' };
    }
    if (item.kind === 'trade') {
      const date = item.tradeDate ? ` on ${new Date(item.tradeDate + 'T12:00').toLocaleDateString()}` : '';
      const after = item.sharesAfter != null ? ` Now holds ${fmtNum(item.sharesAfter)} shares.` : '';
      if (item.action === 'buy') {
        const v = item.boughtValue ? ` (~${fmtMoney(item.boughtValue)})` : '';
        return { badge: ['Bought', 'b-buy'], title: `${fundLink} bought <span class="buy num">${fmtNum(item.bought)}</span> shares of ${companyName(item)}${v}`, sub: `Trade${date}.${after}` };
      }
      if (item.action === 'sell') {
        const v = item.soldValue ? ` (~${fmtMoney(item.soldValue)})` : '';
        return { badge: ['Sold', 'b-sell'], title: `${fundLink} sold <span class="sell num">${fmtNum(item.sold)}</span> shares of ${companyName(item)}${v}`, sub: `Trade${date}.${after}` };
      }
      const what = item.codes?.length ? item.codes.join(', ') : 'Ownership update';
      return { badge: ['Trade', 'b-other'], title: `${fundLink} reported a change in ${companyName(item)}`, sub: `${esc(what)}${date}.${after}` };
    }
    if (item.kind === 'stake') {
      const amended = /\/A$/.test(item.form);
      const activist = /13D/.test(item.form);
      const pct = item.percent != null ? `${item.percent}%` : 'a 5%+ stake';
      const shares = item.shares ? ` (${fmtNum(item.shares)} shares)` : '';
      const verb = amended ? 'now owns' : 'disclosed owning';
      const type = activist ? 'Activist stake: plans to influence the company.' : 'Passive stake.';
      const below = amended && item.percent != null && item.percent < 5 ? ' Dropped below 5%, so it no longer has to report.' : '';
      const ev = item.eventDate ? ` As of ${new Date(item.eventDate + 'T12:00').toLocaleDateString()}.` : '';
      return {
        badge: [amended ? 'Stake update' : 'New stake', 'b-stake'],
        title: item.issuer ? `${fundLink} ${verb} <span class="num">${esc(pct)}</span> of ${companyName(item)}${shares}` : `${fundLink} filed a ${esc(item.form)}`,
        sub: `${type}${below}${ev}`,
      };
    }
    // portfolio (13F)
    const q = quarterName(item.period);
    if (item.totalValue != null) {
      const c = item.counts || {};
      return {
        badge: ['Portfolio', 'b-port'],
        title: `${fundLink} reported its ${esc(q)} portfolio: <span class="num">${fmtNum(item.positions)}</span> positions worth <span class="num">${fmtMoney(item.totalValue)}</span>`,
        sub: `<span class="buy">${fmtNum(c.new)} new</span> · ${fmtNum(c.increased)} added to · ${fmtNum(c.decreased)} trimmed · <span class="sell">${fmtNum(c.closed)} sold out</span> · <a href="#/fund/${esc(item.fundId)}">See the changes →</a>`,
      };
    }
    return { badge: ['Portfolio', 'b-port'], title: `${fundLink} ${item.amendment ? 'corrected' : 'reported'} its ${esc(q)} portfolio`, sub: item.amendment ? 'Amendment to an earlier quarterly report.' : 'Quarterly holdings report (13F).' };
  }

  // ------------------------------------------------------------ views

  function viewFeed() {
    const { fund, kind } = state.filter;
    const items = state.feed.items.filter((i) => (fund === 'all' || i.fundId === fund) && (kind === 'all' || i.kind === kind));
    const fundOpts = state.funds.funds.map((f) => `<option value="${esc(f.id)}"${f.id === fund ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
    const kindChips = ['all', 'trade', 'stake', 'portfolio'].map((k) =>
      `<button class="chip" data-kind="${k}" aria-pressed="${k === kind}">${k === 'all' ? 'Everything' : KIND_LABEL[k]}</button>`).join('');
    const canNotify = 'Notification' in window && Notification.permission === 'default';

    let lastDay = '';
    const rows = items.slice(0, 300).map((item) => {
      const d = describe(item);
      const when = item.accepted || item.filed;
      const day = dayLabel(when);
      const header = day !== lastDay ? `<div class="day">${esc(day)}</div>` : '';
      lastDay = day;
      const fresh = state.lastSeen && when > state.lastSeen ? ' fresh' : '';
      return `${header}<article class="item${fresh}">
        <span class="badge ${d.badge[1]}">${esc(d.badge[0])}</span>
        <div><p class="item-title">${d.title}</p><p class="item-sub">${d.sub}</p></div>
        <div class="item-meta"><div title="${esc(new Date(when).toLocaleString())}">${esc(timeAgo(when))}</div><a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.form)} ↗</a></div>
      </article>`;
    }).join('');

    app.innerHTML = `
      <h1>Live feed</h1>
      <p class="lede">Every new SEC filing from the funds we track, newest first. Updates automatically.</p>
      <div class="filters">
        <select class="chip" id="fundSel" aria-label="Fund"><option value="all">All funds</option>${fundOpts}</select>
        ${kindChips}
        <span class="spacer"></span>
        ${canNotify ? '<button class="btn" id="notifyBtn">🔔 Alert me</button>' : ''}
      </div>
      <div class="feed">${rows || '<div class="empty">No filings match these filters.</div>'}</div>`;

    app.querySelector('#fundSel').onchange = (e) => { state.filter.fund = e.target.value; render(); };
    app.querySelectorAll('[data-kind]').forEach((b) => (b.onclick = () => { state.filter.kind = b.dataset.kind; render(); }));
    const nb = app.querySelector('#notifyBtn');
    if (nb) nb.onclick = async () => { try { await Notification.requestPermission(); } catch {} render(); };
  }

  function viewFunds() {
    const cards = state.funds.funds.map((f) => {
      if (f.error) return `<div class="card"><h3>${esc(f.name)}</h3><div class="who">Could not load: ${esc(f.error)}</div></div>`;
      const h = f.holdings;
      return `<a class="card" href="#/fund/${esc(f.id)}">
        <h3>${esc(f.name)}</h3>
        <div class="who">${esc(f.manager)}${f.style ? ` <span class="tag style">${esc(f.style)}</span>` : ''}</div>
        <div class="stats">
          <div class="stat"><div class="k">Portfolio</div><div class="v num">${h ? fmtMoney(h.totalValue) : '—'}</div></div>
          <div class="stat"><div class="k">Positions</div><div class="v num">${h ? fmtNum(h.positions) : '—'}</div></div>
          <div class="stat"><div class="k">As of</div><div class="v">${h ? esc(quarterName(h.period)) : '—'}</div></div>
        </div>
        ${h?.counts ? `<div class="pills"><span class="pill buy">${fmtNum(h.counts.new)} new</span><span class="pill">${fmtNum(h.counts.increased)} added</span><span class="pill">${fmtNum(h.counts.decreased)} trimmed</span><span class="pill sell">${fmtNum(h.counts.closed)} sold out</span></div>` : ''}
        ${h?.top?.length ? `<div class="top3">Biggest: ${h.top.map((n) => esc(titleCase(n))).join(' · ')}</div>` : ''}
      </a>`;
    }).join('');
    app.innerHTML = `<h1>Funds</h1><p class="lede">The hedge funds we track. Tap one to see what it bought and sold last quarter.</p><div class="grid">${cards}</div>`;
  }

  const FUND_TABS = [
    ['new', 'New buys'],
    ['increased', 'Added to'],
    ['decreased', 'Trimmed'],
    ['closed', 'Sold out'],
    ['top', 'Biggest holdings'],
  ];

  async function viewFund(id) {
    const meta = state.funds.funds.find((f) => f.id === id);
    if (!meta) { app.innerHTML = '<div class="empty">Fund not found. <a href="#/funds">See all funds</a></div>'; return; }
    app.innerHTML = '<div class="empty">Loading…</div>';
    let f;
    try { f = await loadFund(id); } catch (err) { app.innerHTML = `<div class="empty">Could not load this fund: ${esc(err.message)}</div>`; return; }
    if (location.hash !== `#/fund/${id}`) return; // user navigated away
    const h = f.holdings;
    const tab = state.fundTab;

    let table = '<div class="empty">This fund has no quarterly 13F report on file.</div>';
    if (h) {
      const rows = tab === 'top' ? h.top : h.changes[tab] || [];
      const showChange = tab !== 'top';
      const body = rows.map((r) => {
        const opt = r.putCall ? `<span class="tag ${r.putCall.toLowerCase()}">${esc(r.putCall.toUpperCase())}</span>` : '';
        const change = showChange ? `<td class="r num ${r.change > 0 ? 'buy' : 'sell'}">${r.change > 0 ? '+' : ''}${fmtNum(r.change)}${r.pct != null ? ` <span class="muted">(${r.pct > 0 ? '+' : ''}${fmtPct(r.pct, 0)})</span>` : ''}</td>` : '';
        const value = tab === 'closed' ? fmtMoney(r.prevValue) : fmtMoney(r.value);
        const last = tab === 'top' ? `<td class="r num">${fmtPct(r.weight)}</td>` : '';
        return `<tr><td class="name">${esc(titleCase(r.name))}${opt}<div class="muted" style="font-size:12px;font-weight:400">${esc(r.cls)}</div></td>${change}<td class="r num">${fmtNum(r.shares)}</td><td class="r num">${value}</td>${last}</tr>`;
      }).join('');
      const head = `<tr><th>Company</th>${showChange ? '<th class="r">Shares change</th>' : ''}<th class="r">${tab === 'closed' ? 'Shares sold' : 'Shares held'}</th><th class="r">${tab === 'closed' ? 'Value last quarter' : 'Value'}</th>${tab === 'top' ? '<th class="r">% of portfolio</th>' : ''}</tr>`;
      const count = tab === 'top' ? h.positions : h.counts[tab];
      table = rows.length
        ? `<div class="table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>
           <p class="note">Showing the ${rows.length} largest of ${fmtNum(count)} by value. ${h.previousPeriod ? `Compared with ${esc(quarterName(h.previousPeriod))}.` : ''} CALL/PUT rows are options bets, not shares. <a href="${esc(h.url)}" target="_blank" rel="noopener">Full filing ↗</a></p>`
        : '<div class="empty">Nothing in this list for this quarter.</div>';
    }

    const recent = state.feed.items.filter((i) => i.fundId === id).slice(0, 8).map((item) => {
      const d = describe(item);
      return `<article class="item"><span class="badge ${d.badge[1]}">${esc(d.badge[0])}</span><div><p class="item-title">${d.title}</p><p class="item-sub">${d.sub}</p></div><div class="item-meta">${esc(timeAgo(item.accepted || item.filed))}<br><a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.form)} ↗</a></div></article>`;
    }).join('');

    app.innerHTML = `
      <a class="back" href="#/funds">← All funds</a>
      <div class="fund-head">
        <div><h1>${esc(f.name)}</h1><div class="muted">${esc(f.manager)} · SEC name: ${esc(f.secName || '')}</div></div>
        ${h ? `<div class="stats">
          <div class="stat"><div class="k">Portfolio value</div><div class="v num">${fmtMoney(h.totalValue)}</div></div>
          <div class="stat"><div class="k">Positions</div><div class="v num">${fmtNum(h.positions)}</div></div>
          <div class="stat"><div class="k">Quarter</div><div class="v">${esc(quarterName(h.period))}</div></div>
          <div class="stat"><div class="k">Filed</div><div class="v">${esc(new Date(h.filed + 'T12:00').toLocaleDateString())}</div></div>
        </div>` : ''}
      </div>
      ${h ? `<div class="subtabs">${FUND_TABS.map(([k, label]) => `<button class="chip" data-tab="${k}" aria-pressed="${k === tab}">${label}${k !== 'top' && h.counts[k] != null ? ` <span class="muted">${fmtNum(h.counts[k])}</span>` : ''}</button>`).join('')}</div>` : ''}
      ${table}
      <h2>Recent filings</h2>
      <div class="feed">${recent || '<div class="empty">No filings in the last year.</div>'}</div>`;

    app.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { state.fundTab = b.dataset.tab; viewFund(id); }));
  }


  async function viewInsiders() {
    app.innerHTML = '<div class="empty">Loading insider buys…</div>';
    let d;
    try { d = await getJSON('data/insiders.json'); } catch (err) {
      app.innerHTML = `<div class="empty">No insider data yet. It appears after the next data update.<br><small>${esc(err.message)}</small></div>`;
      return;
    }
    if (location.hash !== '#/insiders') return;
    const day = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const clusters = d.clusters.map((c) => `<article class="item">
        <span class="badge b-buy">${c.insiders} insiders</span>
        <div><p class="item-title">${c.insiders} insiders bought <strong>${esc(titleCase(c.issuer))}</strong>${c.ticker ? ` <span class="muted">(${esc(c.ticker)})</span>` : ''}: <span class="buy num">${fmtMoney(c.value)}</span> total</p>
          <p class="item-sub">${c.buys.map((b) => `${esc(titleCase(b.insider))} <span class="muted">(${esc(b.role || 'insider')})</span> ${fmtMoney(b.value)}`).join(' · ')}</p></div>
        <div class="item-meta">${esc(day(c.last))}</div>
      </article>`).join('');
    const rows = d.buys.slice(0, 200).map((b) => `<tr>
        <td>${esc(day(b.accepted))}</td>
        <td class="name">${esc(titleCase(b.issuer))}${b.ticker ? ` <span class="muted">${esc(b.ticker)}</span>` : ''}</td>
        <td class="why" style="color:var(--text)">${esc(titleCase(b.insider))}<div class="muted" style="font-size:12px">${esc(b.role || '')}${b.exec === false ? ' · not a company executive' : ''}</div></td>
        <td class="r num buy">${fmtMoney(b.value)}</td>
        <td class="r num">${b.avgPrice ? '$' + b.avgPrice.toFixed(2) : '—'}</td>
        <td><a href="${esc(b.url)}" target="_blank" rel="noopener">Form 4 ↗</a></td>
      </tr>`).join('');
    app.innerHTML = `
      <h1>Insider buys</h1>
      <p class="lede">Company executives and directors buying their own company's stock with their own money, from every Form 4 filed with the SEC. Purchases of $${fmtShort(d.minBuy)}+ in the last ${d.days} days.</p>
      <div class="callout" style="max-width:none">Insiders sell for many reasons (taxes, a new house), but they usually <strong>buy</strong> for only one: they think the stock will go up. It's a stronger sign when <strong>several</strong> insiders at the same company buy around the same time.</div>
      <h2>Several insiders buying the same company</h2>
      <div class="feed">${clusters || '<div class="empty">None right now. This list fills in over the next few days of data.</div>'}</div>
      <h2>All recent insider purchases</h2>
      ${rows ? `<div class="table-wrap"><table><thead><tr><th>Filed</th><th>Company</th><th>Who</th><th class="r">Bought</th><th class="r">Avg. price</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty">No purchases yet.</div>'}
      <p class="note">Updated ${esc(timeAgo(d.generatedAt))}.</p>`;
  }

  function viewAbout() {
    app.innerHTML = `<div class="prose">
      <h1>How it works</h1>
      <p class="lede">App Ticker reads official filings that big investment funds must send to the U.S. Securities and Exchange Commission (SEC).</p>
      <div class="callout"><strong>Why isn't this real-time?</strong> Funds don't publish their trades as they happen, and nobody can legally see them live. The law gives funds a few days to a few weeks to report. App Ticker shows each filing within minutes of it going public. That's as fast as anyone can get this information.</div>
      <h2>The three kinds of filing</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Shown as</th><th>Filing</th><th>When it's filed</th></tr></thead>
        <tbody>
          <tr><td><span class="badge b-buy">Bought</span> <span class="badge b-sell">Sold</span></td><td>Form 4</td><td style="white-space:normal">Within 2 business days of a trade, but only when the fund owns 10%+ of that company</td></tr>
          <tr><td><span class="badge b-stake">New stake</span></td><td>Schedule 13D / 13G</td><td style="white-space:normal">When a fund crosses 5% ownership of a company. 13D means it wants to influence the company (activist); 13G means it's a passive investor</td></tr>
          <tr><td><span class="badge b-port">Portfolio</span></td><td>13F</td><td style="white-space:normal">Every 3 months, up to 45 days after the quarter ends. Lists every U.S. stock and option the fund holds</td></tr>
        </tbody>
      </table></div>
      <h2>Things to know</h2>
      <ul>
        <li>13F reports only show what a fund held on the last day of the quarter, not every trade in between.</li>
        <li>CALL and PUT rows are options: bets that a stock will go up (call) or down (put), or hedges.</li>
        <li>Giant funds like Citadel and Millennium trade thousands of stocks, often for very short periods, so a single position may not mean much.</li>
        <li>Short sales and non-U.S. stocks aren't in 13F reports.</li>
      </ul>
      <p class="muted">This site is for information only and is not investment advice.</p>
    </div>`;
  }

  // ------------------------------------------------------------ router

  async function render() {
    const hash = location.hash || '#/';
    const page = hash.startsWith('#/fund/') ? 'funds' : hash === '#/funds' ? 'funds' : hash === '#/about' ? 'about' : hash === '#/trades' ? 'trades' : hash === '#/insiders' ? 'insiders' : 'feed';
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === page));
    if (hash === '#/about') return viewAbout();
    if (hash === '#/insiders') return viewInsiders();
    if (hash === '#/trades') return window.AppTickerTrades.render(app, { esc, fmtNum, fmtMoney, fmtPct, timeAgo, getJSON });
    if (!state.feed) return;
    if (hash.startsWith('#/fund/')) return viewFund(decodeURIComponent(hash.slice(7)));
    if (hash === '#/funds') return viewFunds();
    return viewFeed();
  }

  async function start() {
    app.innerHTML = '<div class="empty">Loading the latest filings…</div>';
    try {
      await loadAll();
    } catch (err) {
      statusEl.textContent = 'No data yet';
      statusEl.classList.add('stale');
      app.innerHTML = `<div class="empty">No data yet. Run <code>npm run fetch</code> first, or wait for the next automatic update.<br><small>${esc(err.message)}</small></div>`;
      return;
    }
    render();
    // Remember the newest filing so next visit can mark newer ones as NEW.
    const newest = state.feed.items[0];
    if (newest) store('lastSeen', newest.accepted || newest.filed);
  }

  window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });
  setInterval(async () => {
    try {
      const before = state.feed?.generatedAt;
      await loadAll();
      if (state.feed.generatedAt !== before && !location.hash.startsWith('#/fund/')) render();
    } catch { /* keep showing what we have */ }
  }, REFRESH_MS);
  setInterval(updateStatus, 30 * 1000);
  start();
})();
