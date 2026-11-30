// "My trades" page: reads public/trading.json (kept up to date by the
// scheduled trading task) and shows every trade with its profit or loss.
(() => {
  'use strict';

  let tab = 'all';
  const open = new Set();
  const SLOTS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];

  // Works out prices, quantities and profit for one trade from its fills.
  function compute(t) {
    const mult = t.multiplier || 1; // 100 for standard options contracts
    const short = t.direction === 'short';
    const fills = t.fills || [];
    const entries = fills.filter((f) => (short ? f.side === 'sell' : f.side === 'buy'));
    const exits = fills.filter((f) => (short ? f.side === 'buy' : f.side === 'sell'));
    const sum = (list, fn) => list.reduce((s, f) => s + fn(f), 0);
    const inQty = sum(entries, (f) => +f.qty);
    const inCost = sum(entries, (f) => f.qty * f.price) * mult;
    const outQty = sum(exits, (f) => +f.qty);
    const outValue = sum(exits, (f) => f.qty * f.price) * mult;
    const avgIn = inQty ? inCost / inQty / mult : null;
    const avgOut = outQty ? outValue / outQty / mult : null;
    const held = Math.max(inQty - outQty, 0);
    const sign = short ? -1 : 1;
    const realized = avgIn != null && outQty ? sign * (avgOut - avgIn) * outQty * mult : 0;
    const unrealized = held && t.lastPrice != null && avgIn != null ? sign * (t.lastPrice - avgIn) * held * mult : 0;
    const pnl = realized + unrealized;
    const pct = inCost ? pnl / inCost : null;
    const start = t.openedAt || fills[0]?.t;
    const end = t.closedAt || (t.status === 'closed' ? fills.at(-1)?.t : null);
    const days = start ? ((end ? new Date(end) : new Date()) - new Date(start)) / 864e5 : null;
    return { inQty, inCost, outQty, outValue, avgIn, avgOut, held, realized, unrealized, pnl, pct, days, start, end, value: held && t.lastPrice != null ? held * t.lastPrice * mult : null };
  }

  function fmtDays(d) {
    if (d == null) return '—';
    if (d < 1) return `${Math.max(1, Math.round(d * 24))} hr`;
    const n = Math.round(d);
    return `${n} day${n === 1 ? '' : 's'}`;
  }

  function money(n, signed = true) {
    if (n == null) return '—';
    const s = '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (!signed) return s;
    return n > 0 ? `+${s}` : n < 0 ? `−${s}` : s;
  }
  const pctTxt = (n, d = 2) => (n == null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n * 100).toFixed(d)}%`);
  const price = (n) => (n == null ? '—' : '$' + (+n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 6 : 2 }));
  const qty = (n) => (n == null ? '—' : (+n).toLocaleString('en-US', { maximumFractionDigits: 6 }));
  const cls = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
  const when = (iso) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  function niceStep(raw) {
    const p = 10 ** Math.floor(Math.log10(raw || 1));
    const m = raw / p;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  }

  // Account value vs. the same money in SPY, with a hover crosshair.
  function chart(d, h) {
    const history = d.equityHistory || [];
    const start = d.startingCash;
    if (history.length < 2) {
      return `<div class="empty">${h.icon('trend')}The chart fills in after the first few trading runs.<br><small>${history.length} data point${history.length === 1 ? '' : 's'} so far.</small></div>`;
    }
    const base = d.benchmark?.startPrice;
    const pts = history.map((p) => ({ t: new Date(p.t).getTime(), eq: p.equity, spy: base && p.spy ? (start * p.spy) / base : null }));
    const vals = [start, ...pts.map((p) => p.eq), ...pts.map((p) => p.spy).filter((v) => v != null)];
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const span = hi - lo || start * 0.01;
    const step = niceStep(span / 4);
    lo = Math.floor((lo - span * 0.08) / step) * step;
    hi = Math.ceil((hi + span * 0.08) / step) * step;
    const W = 1000, H = 1000;
    const t0 = pts[0].t, t1 = pts.at(-1).t;
    const X = (t) => ((t - t0) / (t1 - t0 || 1)) * W;
    const Y = (v) => H - ((v - lo) / (hi - lo || 1)) * H;
    const path = (key) => {
      let s = '', on = false;
      for (const p of pts) { if (p[key] == null) continue; s += `${on ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p[key]).toFixed(1)}`; on = true; }
      return s;
    };
    const eqLine = path('eq');
    const spyLine = path('spy');
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
    const yl = ticks.map((v) => `<span class="ylab" style="top:${(Y(v) / H) * 100}%">$${Math.round(v).toLocaleString('en-US')}</span>`).join('');
    const grid = ticks.map((v) => `<line x1="0" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('');
    const dayFmt = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const last = pts.at(-1);
    return `<div class="linechart" id="eqChart">
        ${yl}
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
          ${grid}
          <line x1="0" x2="${W}" y1="${Y(start)}" y2="${Y(start)}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
          <path d="${eqLine} L${X(last.t)},${H} L0,${H} Z" fill="var(--s1)" opacity=".09"/>
          ${spyLine ? `<path d="${spyLine}" fill="none" stroke="var(--text-3)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
          <path d="${eqLine}" fill="none" stroke="var(--s1)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
        </svg>
        <div class="xh"></div><div class="dot" data-k="eq" style="background:var(--s1)"></div><div class="dot" data-k="spy" style="background:var(--text-3)"></div>
        <div class="hit" role="img" aria-label="Account value over time, ${h.esc(money(last.eq, false))} now"></div>
      </div>
      <div class="xaxis" style="margin-left:52px"><span>${h.esc(dayFmt(t0))}</span><span>${h.esc(dayFmt(t1))}</span></div>
      <script type="application/json" id="eqData">${JSON.stringify({ pts, W, H, lo, hi, t0, t1, start }).replace(/</g, '\\u003c')}</script>`;
  }

  function wireChart(app, h) {
    const box = app.querySelector('#eqChart');
    const raw = app.querySelector('#eqData');
    if (!box || !raw) return;
    const { pts, lo, hi, t0, t1, start } = JSON.parse(raw.textContent);
    const hit = box.querySelector('.hit'), xh = box.querySelector('.xh');
    const dots = { eq: box.querySelector('[data-k="eq"]'), spy: box.querySelector('[data-k="spy"]') };
    const fx = (t) => (t - t0) / (t1 - t0 || 1);
    const fy = (v) => 1 - (v - lo) / (hi - lo || 1);
    hit.onpointermove = (e) => {
      const r = hit.getBoundingClientRect();
      const f = (e.clientX - r.left) / r.width;
      let best = pts[0];
      for (const p of pts) if (Math.abs(fx(p.t) - f) < Math.abs(fx(best.t) - f)) best = p;
      const left = fx(best.t) * 100 + '%';
      xh.style.display = 'block'; xh.style.left = left;
      for (const k of ['eq', 'spy']) {
        if (best[k] == null) { dots[k].style.display = 'none'; continue; }
        dots[k].style.display = 'block'; dots[k].style.left = left; dots[k].style.top = fy(best[k]) * 100 + '%';
      }
      const rows = [['My account', 'var(--s1)', `${money(best.eq, false)} (${pctTxt(best.eq / start - 1)})`]];
      if (best.spy != null) rows.push(['S&P 500', 'var(--text-3)', `${money(best.spy, false)} (${pctTxt(best.spy / start - 1)})`]);
      h.showTip(h.tipHTML(when(best.t), rows), e);
    };
    hit.onpointerleave = () => { xh.style.display = 'none'; dots.eq.style.display = dots.spy.style.display = 'none'; h.hideTip(); };
  }

  function benchKpi(d, total, h) {
    const last = (d.equityHistory || []).filter((p) => p.spy).at(-1);
    if (!d.benchmark?.startPrice || !last) return '';
    const spyRet = last.spy / d.benchmark.startPrice - 1;
    const diff = total / d.startingCash - spyRet;
    return h.kpi('vs. S&amp;P 500', 'target', pctTxt(diff), `S&amp;P 500 ${pctTxt(spyRet)} since start`, cls(diff));
  }

  function planPanels(d, h) {
    const p = d.plan;
    if (!p) return '';
    const held = (d.trades || []).filter((t) => t.status !== 'closed').map((t) => t.symbol);
    const watch = (p.watchlist || []).map((w) => w.symbol);
    const mine = new Set([...held, ...watch].map((v) => v.toUpperCase()));
    const earn = [];
    for (const [date, rows] of Object.entries(d._earnings?.days || {})) {
      for (const r of rows) if (mine.has(r.symbol.toUpperCase())) earn.push({ date, event: `${r.symbol} reports earnings (${r.time})`, earnings: true, held: held.includes(r.symbol) });
    }
    const today = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    const upcoming = [...(p.upcoming || []), ...earn].filter((u) => u.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    const wl = (p.watchlist || []).map((w) => `<tr>
        <td><span class="sym"><span class="ticker-av">${h.esc(w.symbol.split('/')[0].slice(0, 4))}</span><b>${h.esc(w.symbol)}</b></span>${(d.trades || []).some((t) => t.symbol === w.symbol && t.status !== 'closed') ? '<span class="tag call">In portfolio</span>' : ''}</td>
        <td class="wrap" style="color:var(--text)">${h.esc(w.idea || '')}</td>
        <td class="wrap">${h.esc(w.trigger || '')}</td></tr>`).join('');
    const ups = upcoming.slice(0, 10).map((u) => {
      const dt = new Date(u.date + 'T12:00');
      return `<div class="tl"><div class="date"><small>${h.esc(dt.toLocaleDateString(undefined, { month: 'short' }))}</small><b>${dt.getDate()}</b></div>
        <div class="ev">${u.earnings ? `<span class="badge ${u.held ? 'b-warn' : 'b-stake'}" style="margin-bottom:3px">${h.icon('calendar')}Earnings${u.held ? ' · held' : ''}</span><br>` : ''}${h.esc(u.event)}
          <div class="muted" style="font-size:12px">${h.esc(dt.toLocaleDateString(undefined, { weekday: 'long' }))}</div></div></div>`;
    }).join('');
    return `<div class="cols">
      <section class="panel">
        <div class="panel-head"><div><h2>Watchlist</h2><div class="sub">Ideas and the trigger each one is waiting for</div></div></div>
        ${wl ? `<div class="table-wrap"><table><thead><tr><th>Symbol</th><th>Idea</th><th>Waiting for</th></tr></thead><tbody>${wl}</tbody></table></div>` : `<div class="empty">${h.icon('search')}Nothing on the watchlist.</div>`}
      </section>
      <section class="panel">
        <div class="panel-head"><div><h2>Coming up</h2><div class="sub">Events and earnings that could move positions</div></div></div>
        ${ups ? `<div class="timeline">${ups}</div>` : `<div class="empty">${h.icon('calendar')}Nothing scheduled.</div>`}
      </section>
    </div>`;
  }

  function allocation(d, computed, h) {
    const cash = d.snapshot?.cash ?? d.startingCash;
    const active = computed.filter((x) => x.t.status === 'open');
    const parts = active.map((x, i) => ({ label: x.t.symbol, value: x.c.value ?? x.c.inCost, color: SLOTS[i % SLOTS.length] }));
    const pending = computed.filter((x) => x.t.status === 'pending');
    const pendingAmt = pending.reduce((s, x) => s + (x.t.pendingOrders || []).filter((o) => o.side === 'buy').reduce((a, o) => a + (+o.notional || 0), 0), 0);
    let freeCash = cash;
    if (!active.length && pendingAmt) {
      pending.forEach((x, i) => parts.push({ label: `${x.t.symbol} (queued)`, value: (x.t.pendingOrders || []).reduce((a, o) => a + (+o.notional || 0), 0), color: SLOTS[i % SLOTS.length] }));
      freeCash = Math.max(cash - pendingAmt, 0);
    }
    parts.push({ label: 'Cash', value: freeCash, color: 'var(--surface-3)' });
    const total = parts.reduce((s, p) => s + p.value, 0) || 1;
    const tipRows = parts.map((p) => [p.label, p.color, `${money(p.value, false)} · ${(p.value / total * 100).toFixed(0)}%`]);
    const bar = `<div class="segbar" style="height:14px;border-radius:7px" ${h.tipAttr('Allocation', tipRows)}>${parts.filter((p) => p.value > 0).map((p) => `<span style="flex:${p.value} 0 0;background:${p.color}"></span>`).join('')}</div>`;
    const list = parts.map((p) => `<div><i class="sw" style="background:${p.color}"></i><span class="n">${h.esc(p.label)}</span><span class="p">${money(p.value, false)}</span></div>`).join('');
    return `<section class="panel">
      <div class="panel-head"><div><h2>Allocation</h2><div class="sub">${active.length ? 'Current positions and cash' : pendingAmt ? 'Orders queued for the next market open' : 'All in cash'}</div></div></div>
      <div class="panel-body">${bar}<div class="dlist" style="margin-top:16px">${list}</div></div>
    </section>`;
  }

  function tradeRow(t, h) {
    const c = compute(t);
    const isOpen = open.has(t.id);
    const status = t.status === 'closed' ? '<span class="badge b-other">Closed</span>'
      : t.status === 'pending' ? `<span class="badge b-stake">${h.icon('clock')}Pending</span>`
      : `<span class="badge ${t.direction === 'short' ? 'b-sell' : 'b-buy'}">${h.icon(t.direction === 'short' ? 'down' : 'up')}${t.direction === 'short' ? 'Short' : 'Holding'}</span>`;
    const pnlCell = t.status === 'pending' ? '<span class="muted">—</span>'
      : `<span class="${cls(c.pnl)}" style="font-weight:600">${money(c.pnl)}</span>${c.pct != null ? ` <span class="delta ${cls(c.pct)}">${pctTxt(c.pct, 1)}</span>` : ''}`;
    const pending = (t.pendingOrders || []).map((o) => `<li>Waiting to ${h.esc(o.side)} ${o.notional ? '$' + h.fmtNum(o.notional) : qty(o.qty) + ' shares'}${o.note ? ' · ' + h.esc(o.note) : ''}</li>`).join('');
    const fills = (t.fills || []).map((f) => `<tr>
        <td>${h.esc(when(f.t))}</td>
        <td><span class="badge ${f.side === 'buy' ? 'b-buy' : 'b-sell'}">${h.icon(f.side === 'buy' ? 'up' : 'down')}${f.side === 'buy' ? 'Buy' : 'Sell'}</span></td>
        <td class="r num">${qty(f.qty)}</td><td class="r num">${price(f.price)}</td>
        <td class="r num">${money(f.qty * f.price * (t.multiplier || 1), false)}</td>
        <td class="wrap">${h.esc(f.reason || '')}</td></tr>`).join('');
    const detail = isOpen ? `<tr class="detail"><td colspan="7">
        <div class="why-box"><div><strong>Why I bought it:</strong> ${h.esc(t.thesis || '—')}</div>
          ${t.signals?.length ? `<div class="pills">${t.signals.map((s) => `<span class="pill">${h.esc(s)}</span>`).join('')}</div>` : ''}
          ${t.exitReason ? `<div><strong>Why I sold:</strong> ${h.esc(t.exitReason)}</div>` : ''}
          ${t.notes ? `<div><strong>Notes:</strong> ${h.esc(t.notes)}</div>` : ''}
          ${t.stopPrice ? `<div><strong>Protective stop:</strong> ${price(t.stopPrice)}</div>` : ''}
        </div>
        ${pending ? `<ul>${pending}</ul>` : ''}
        ${fills ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Action</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Total</th><th>Reason</th></tr></thead><tbody>${fills}</tbody></table></div>` : ''}
        <div class="stats">
          <div class="stat"><div class="k">Invested</div><div class="v">${money(c.inCost, false)}</div></div>
          <div class="stat"><div class="k">Realized (sold)</div><div class="v ${cls(c.realized)}">${money(c.realized)}</div></div>
          <div class="stat"><div class="k">Unrealized (still held)</div><div class="v ${cls(c.unrealized)}">${money(c.unrealized)}</div></div>
          ${t.lastPrice != null && t.status !== 'closed' ? `<div class="stat"><div class="k">Last price</div><div class="v">${price(t.lastPrice)}</div></div>` : ''}
        </div>
      </td></tr>` : '';
    return `<tr class="trade${isOpen ? ' expanded' : ''}" data-id="${h.esc(t.id)}" tabindex="0" aria-expanded="${isOpen}">
        <td class="name"><span class="sym"><span class="caret">${h.icon('right')}</span><span class="ticker-av">${h.esc(t.symbol.split('/')[0].slice(0, 4))}</span><span><b>${h.esc(t.symbol)}</b>${t.assetClass && t.assetClass !== 'stock' ? `<span class="tag plain">${h.esc(t.assetClass)}</span>` : ''}<div class="muted" style="font-size:12px;font-weight:400">${h.esc(t.name || '')}</div></span></span></td>
        <td>${status}</td>
        <td class="r num">${price(c.avgIn)}</td>
        <td class="r num">${t.status === 'closed' ? price(c.avgOut) : price(t.lastPrice)}</td>
        <td class="r num">${pnlCell}</td>
        <td class="r num">${fmtDays(c.days)}</td>
        <td class="r num muted">${c.start ? h.esc(new Date(c.start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) : '—'}</td>
      </tr>${detail}`;
  }

  async function render(app, h) {
    app.innerHTML = '<div class="empty boxed">Loading trades…</div>';
    let d;
    let earnings = null;
    try { earnings = await h.getJSON('data/earnings.json'); } catch { /* optional */ }
    try { d = await h.getJSON('trading.json'); d._earnings = earnings; } catch (err) {
      app.innerHTML = `<div class="empty boxed">${h.icon('inbox')}No trading record yet.<br><small>${h.esc(err.message)}</small></div>`;
      return;
    }
    if (location.hash !== '#/trades') return;
    draw(app, h, d);
  }

  function draw(app, h, d) {
    const trades = d.trades || [];
    const computed = trades.map((t) => ({ t, c: compute(t) }));
    const closed = computed.filter((x) => x.t.status === 'closed');
    const active = computed.filter((x) => x.t.status !== 'closed');
    const equity = d.snapshot?.equity ?? d.startingCash;
    const total = equity - d.startingCash;
    const realized = computed.reduce((s, x) => s + x.c.realized, 0);
    const unrealized = computed.reduce((s, x) => s + x.c.unrealized, 0);
    const wins = closed.filter((x) => x.c.pnl > 0);
    const losses = closed.filter((x) => x.c.pnl < 0);
    const best = [...closed].sort((a, b) => b.c.pnl - a.c.pnl)[0];
    const worst = [...closed].sort((a, b) => a.c.pnl - b.c.pnl)[0];
    const avgHold = closed.length ? closed.reduce((s, x) => s + (x.c.days || 0), 0) / closed.length : null;

    const list = tab === 'open' ? active : tab === 'closed' ? closed : [...active, ...closed];
    const rows = list.map((x) => tradeRow(x.t, h)).join('');

    const log = (d.log || []).slice().reverse().slice(0, 40).map((l) => `<div class="log-item"><div class="rail"><i></i></div>
        <div class="body"><time>${h.esc(when(l.t))}</time><p>${h.esc(l.text)}</p></div></div>`).join('');

    const highlights = [
      best && best.c.pnl > 0 ? `Best trade: <strong>${h.esc(best.t.symbol)}</strong> <span class="pos">${money(best.c.pnl)}</span>` : '',
      worst && worst.c.pnl < 0 ? `Worst trade: <strong>${h.esc(worst.t.symbol)}</strong> <span class="neg">${money(worst.c.pnl)}</span>` : '',
    ].filter(Boolean).join(' · ');

    app.innerHTML = `
      ${h.pageHead(`${h.icon('wallet')}${h.esc(d.account || 'Paper account')} · simulated money`, 'My trades', `Every trade, with the reason behind it. Updated after each scheduled run during market hours · last update ${h.esc(h.timeAgo(d.updatedAt))}.`)}

      <div class="kpis six">
        ${h.kpi('Account value', 'wallet', money(equity, false), `<span class="delta ${cls(total)}">${pctTxt(total / d.startingCash)}</span> ${money(total)} since ${money(d.startingCash, false)} start`)}
        ${benchKpi(d, total, h)}
        ${h.kpi('Cash', 'dollar', money(d.snapshot?.cash, false), 'ready for new trades')}
        ${h.kpi('Open profit', 'trend', money(unrealized), 'on positions still held', cls(unrealized))}
        ${h.kpi('Locked-in profit', 'trophy', money(realized), 'from shares already sold', cls(realized))}
        ${h.kpi('Win rate', 'target', closed.length ? Math.round((wins.length / closed.length) * 100) + '%' : '—', `${wins.length} won · ${losses.length} lost · avg. hold ${fmtDays(avgHold)}`)}
      </div>

      <div class="cols">
        <section class="panel">
          <div class="panel-head"><div><h2>Account value</h2><div class="sub">Compared with putting the same ${money(d.startingCash, false)} in the S&amp;P 500</div></div>
            <div class="legend"><span><i class="sw line" style="background:var(--s1)"></i>My account</span><span><i class="sw line" style="background:var(--text-3)"></i>S&amp;P 500 (SPY)</span><span><i class="sw dash"></i>Start</span></div></div>
          <div class="panel-body">${chart(d, h)}</div>
        </section>
        <div class="stack">
          ${allocation(d, computed, h)}
          ${d.plan?.marketView ? `<section class="panel"><div class="panel-head"><div><h2>Market view</h2></div></div>
            <div class="panel-body"><p class="market-view">${h.esc(d.plan.marketView)}</p><div class="updated">${h.icon('clock')}Updated ${h.esc(h.timeAgo(d.plan.updatedAt))}</div></div></section>` : ''}
        </div>
      </div>

      ${planPanels(d, h)}

      <section class="panel section">
        <div class="panel-head"><div><h2>Trades</h2><div class="sub">${highlights || 'Tap a row to see why I made the trade and every buy and sell'}</div></div>
          <div class="seg" role="group" aria-label="Trades">
            <button data-ttab="all" aria-pressed="${tab === 'all'}">All <span class="count">${trades.length}</span></button>
            <button data-ttab="open" aria-pressed="${tab === 'open'}">Open <span class="count">${active.length}</span></button>
            <button data-ttab="closed" aria-pressed="${tab === 'closed'}">Closed <span class="count">${closed.length}</span></button>
          </div></div>
        ${rows ? `<div class="table-wrap"><table class="trades">
          <thead><tr><th>Asset</th><th>Status</th><th class="r">Avg. buy price</th><th class="r">Sell / current</th><th class="r">Profit / loss</th><th class="r">Held</th><th class="r">Opened</th></tr></thead>
          <tbody>${rows}</tbody></table></div>` : `<div class="empty">${h.icon('inbox')}No trades in this list yet.</div>`}
      </section>

      <section class="panel section">
        <div class="panel-head"><div><h2>Activity log</h2><div class="sub">What happened on each run, including when I chose not to trade</div></div></div>
        <div class="log">${log || '<div class="empty">Nothing logged yet.</div>'}</div>
      </section>`;

    wireChart(app, h);
    app.querySelectorAll('[data-ttab]').forEach((b) => (b.onclick = () => { tab = b.dataset.ttab; draw(app, h, d); }));
    app.querySelectorAll('tr.trade').forEach((r) => {
      const toggle = () => { const id = r.dataset.id; open.has(id) ? open.delete(id) : open.add(id); draw(app, h, d); };
      r.onclick = toggle;
      r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
    });
  }

  window.AppTickerTrades = { render, compute };
})();
