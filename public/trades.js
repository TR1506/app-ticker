// "My trades" page: reads public/trading.json (kept up to date by the
// scheduled trading task) and shows every trade with its profit or loss.
(() => {
  'use strict';

  let tab = 'all';
  let open = new Set();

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

  function chart(history, start, h, bench) {
    if (!history || history.length < 2) {
      return '<div class="empty" style="padding:24px">The account value chart appears after the first few trading days.</div>';
    }
    const W = 1000, H = 220, P = 8;
    const xs = history.map((p) => new Date(p.t).getTime());
    const ys = history.map((p) => p.equity);
    const base = bench?.startPrice;
    const bs = history.map((p) => (base && p.spy ? (start * p.spy) / base : null));
    const all = [start, ...ys, ...bs.filter((v) => v != null)];
    const minY = Math.min(...all), maxY = Math.max(...all);
    const pad = (maxY - minY || 1) * 0.1;
    const x = (v) => P + ((v - xs[0]) / (xs.at(-1) - xs[0] || 1)) * (W - 2 * P);
    const y = (v) => H - P - ((v - (minY - pad)) / (maxY - minY + 2 * pad)) * (H - 2 * P);
    const line = history.map((p, i) => `${i ? 'L' : 'M'}${x(xs[i]).toFixed(1)},${y(p.equity).toFixed(1)}`).join('');
    let started = false;
    const bline = bs.map((v, i) => {
      if (v == null) return '';
      const cmd = started ? 'L' : 'M';
      started = true;
      return `${cmd}${x(xs[i]).toFixed(1)},${y(v).toFixed(1)}`;
    }).join('');
    const up = ys.at(-1) >= start;
    const color = up ? 'var(--buy)' : 'var(--sell)';
    return `<div class="chart-box"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Account value over time">
      <line x1="0" x2="${W}" y1="${y(start)}" y2="${y(start)}" stroke="var(--border)" stroke-dasharray="6 6" vector-effect="non-scaling-stroke"/>
      <path d="${line} L${x(xs.at(-1))},${H} L${x(xs[0])},${H} Z" fill="${color}" opacity=".08"/>
      ${bline ? `<path d="${bline}" fill="none" stroke="var(--muted)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" opacity=".8"/>` : ''}
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    </svg><div class="chart-legend"><span>${h.esc(new Date(history[0].t).toLocaleDateString())}</span>
      <span><span class="key" style="background:${color}"></span>My account <span class="key" style="background:var(--muted)"></span>Same $${h.fmtNum(start)} in the S&amp;P 500 <span class="key dash"></span>Start</span>
      <span>${h.esc(new Date(history.at(-1).t).toLocaleDateString())}</span></div></div>`;
  }


  function benchKpi(d, total) {
    const last = (d.equityHistory || []).filter((p) => p.spy).at(-1);
    if (!d.benchmark?.startPrice || !last) return '';
    const spyRet = last.spy / d.benchmark.startPrice - 1;
    const diff = total / d.startingCash - spyRet;
    return `<div class="kpi"><div class="k">vs. S&amp;P 500</div><div class="v num ${cls(diff)}">${diff >= 0 ? '+' : ''}${(diff * 100).toFixed(2)}%</div><div class="s muted">S&amp;P 500 ${spyRet >= 0 ? '+' : ''}${(spyRet * 100).toFixed(2)}% since start</div></div>`;
  }

  function planSection(d, h) {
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
    const wl = (p.watchlist || []).map((w) => `<tr><td><strong>${h.esc(w.symbol)}</strong>${(d.trades || []).some((t) => t.symbol === w.symbol && t.status === 'open') ? ' <span class="tag call">HELD</span>' : ''}</td><td class="why" style="color:var(--text)">${h.esc(w.idea || '')}</td><td class="why">${h.esc(w.trigger || '')}</td></tr>`).join('');
    const ups = upcoming.slice(0, 12).map((u) => `<div class="up"><span class="up-date">${h.esc(new Date(u.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))}</span> ${u.earnings ? `<span class="tag ${u.held ? 'put' : 'call'}">EARNINGS</span> ` : ''}${h.esc(u.event)}</div>`).join('');
    return `<h2>Plan &amp; watchlist</h2>
      <div class="why-box">${p.marketView ? `<strong>Market view:</strong> ${h.esc(p.marketView)}` : ''}
        <div class="note" style="margin-top:6px">Updated ${h.esc(h.timeAgo(p.updatedAt))}</div></div>
      ${wl ? `<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Watching</th><th>Idea</th><th>What I'm waiting for</th></tr></thead><tbody>${wl}</tbody></table></div>` : ''}
      ${ups ? `<h3 class="sub">Coming up</h3><div class="upcoming">${ups}</div>` : ''}`;
  }

  function money(n, h, signed = true) {
    if (n == null) return '—';
    const s = '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (!signed) return s;
    return n > 0 ? `+${s}` : n < 0 ? `−${s}` : s;
  }
  const price = (n) => (n == null ? '—' : '$' + (+n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 6 : 2 }));
  const qty = (n) => (n == null ? '—' : (+n).toLocaleString('en-US', { maximumFractionDigits: 6 }));
  const cls = (n) => (n > 0 ? 'buy' : n < 0 ? 'sell' : '');

  function tradeRow(t, h) {
    const c = compute(t);
    const isOpen = open.has(t.id);
    const status = t.status === 'closed' ? '<span class="badge b-other">Closed</span>'
      : t.status === 'pending' ? '<span class="badge b-stake">Pending</span>'
      : `<span class="badge ${t.direction === 'short' ? 'b-sell' : 'b-buy'}">${t.direction === 'short' ? 'Short' : 'Holding'}</span>`;
    const pnlCell = t.status === 'pending' ? '<span class="muted">—</span>'
      : `<span class="${cls(c.pnl)}">${money(c.pnl, h)}</span>${c.pct != null ? ` <span class="muted">(${c.pct > 0 ? '+' : ''}${(c.pct * 100).toFixed(1)}%)</span>` : ''}`;
    const pending = (t.pendingOrders || []).map((o) => `<li>Waiting to ${h.esc(o.side)} ${o.notional ? '$' + h.fmtNum(o.notional) : qty(o.qty) + ' shares'}${o.note ? ' · ' + h.esc(o.note) : ''}</li>`).join('');
    const fills = (t.fills || []).map((f) => `<tr>
        <td>${h.esc(new Date(f.t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</td>
        <td class="${f.side === 'buy' ? 'buy' : 'sell'}" style="font-weight:600;text-transform:uppercase">${h.esc(f.side)}</td>
        <td class="r num">${qty(f.qty)}</td><td class="r num">${price(f.price)}</td>
        <td class="r num">${money(f.qty * f.price * (t.multiplier || 1), h, false)}</td>
        <td class="why">${h.esc(f.reason || '')}</td></tr>`).join('');
    const detail = isOpen ? `<tr class="detail"><td colspan="7">
        <div class="why-box"><strong>Why I bought it:</strong> ${h.esc(t.thesis || '—')}
          ${t.signals?.length ? `<div class="pills" style="margin-top:8px">${t.signals.map((s) => `<span class="pill">${h.esc(s)}</span>`).join('')}</div>` : ''}
          ${t.exitReason ? `<div style="margin-top:8px"><strong>Why I sold:</strong> ${h.esc(t.exitReason)}</div>` : ''}
          ${t.notes ? `<div style="margin-top:8px"><strong>Notes:</strong> ${h.esc(t.notes)}</div>` : ''}
        </div>
        ${pending ? `<ul class="note">${pending}</ul>` : ''}
        ${fills ? `<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>When</th><th>Action</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Total</th><th>Reason</th></tr></thead><tbody>${fills}</tbody></table></div>` : ''}
        <div class="stats" style="margin-top:12px">
          <div class="stat"><div class="k">Invested</div><div class="v num">${money(c.inCost, h, false)}</div></div>
          <div class="stat"><div class="k">Realized (sold)</div><div class="v num ${cls(c.realized)}">${money(c.realized, h)}</div></div>
          <div class="stat"><div class="k">Unrealized (still held)</div><div class="v num ${cls(c.unrealized)}">${money(c.unrealized, h)}</div></div>
          ${t.lastPrice != null && t.status !== 'closed' ? `<div class="stat"><div class="k">Last price</div><div class="v num">${price(t.lastPrice)}</div></div>` : ''}
        </div>
      </td></tr>` : '';
    return `<tr class="trade${isOpen ? ' expanded' : ''}" data-id="${h.esc(t.id)}" tabindex="0" aria-expanded="${isOpen}">
        <td class="name"><span class="caret">${isOpen ? '▾' : '▸'}</span> <strong>${h.esc(t.symbol)}</strong> <span class="muted">${h.esc(t.name || '')}</span>${t.assetClass && t.assetClass !== 'stock' ? ` <span class="tag call">${h.esc(t.assetClass.toUpperCase())}</span>` : ''}</td>
        <td>${status}</td>
        <td class="r num">${price(c.avgIn)}</td>
        <td class="r num">${t.status === 'closed' ? price(c.avgOut) : price(t.lastPrice)}</td>
        <td class="r num">${pnlCell}</td>
        <td class="r num">${fmtDays(c.days)}</td>
        <td class="r num">${c.start ? h.esc(new Date(c.start).toLocaleDateString()) : '—'}</td>
      </tr>${detail}`;
  }

  async function render(app, h) {
    app.innerHTML = '<div class="empty">Loading trades…</div>';
    let d;
    let earnings = null;
    try { earnings = await h.getJSON('data/earnings.json'); } catch { /* optional */ }
    try { d = await h.getJSON('trading.json'); d._earnings = earnings; } catch (err) {
      app.innerHTML = `<div class="empty">No trading record yet.<br><small>${h.esc(err.message)}</small></div>`;
      return;
    }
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

    const log = (d.log || []).slice().reverse().slice(0, 40).map((l) => `<article class="item" style="grid-template-columns:1fr auto">
        <div><p class="item-sub" style="color:var(--text);margin:0">${h.esc(l.text)}</p></div>
        <div class="item-meta">${h.esc(new Date(l.t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</div>
      </article>`).join('');

    app.innerHTML = `
      <h1>My trades</h1>
      <p class="lede">Every trade in the ${h.esc(d.account || 'paper')} account (fake money), with the reason behind it. Updated after each scheduled run · last update ${h.esc(h.timeAgo(d.updatedAt))}.</p>

      <div class="kpis">
        <div class="kpi"><div class="k">Account value</div><div class="v num">${money(equity, h, false)}</div><div class="s ${cls(total)}">${money(total, h)} (${total >= 0 ? '+' : ''}${((total / d.startingCash) * 100).toFixed(2)}%) since ${money(d.startingCash, h, false)} start</div></div>
        ${benchKpi(d, total)}
        <div class="kpi"><div class="k">Cash</div><div class="v num">${money(d.snapshot?.cash, h, false)}</div><div class="s muted">ready for new trades</div></div>
        <div class="kpi"><div class="k">Locked-in profit</div><div class="v num ${cls(realized)}">${money(realized, h)}</div><div class="s muted">from shares already sold</div></div>
        <div class="kpi"><div class="k">Open profit</div><div class="v num ${cls(unrealized)}">${money(unrealized, h)}</div><div class="s muted">on what we still hold</div></div>
        <div class="kpi"><div class="k">Win rate</div><div class="v num">${closed.length ? Math.round((wins.length / closed.length) * 100) + '%' : '—'}</div><div class="s muted">${wins.length} won · ${losses.length} lost · ${closed.length} closed</div></div>
        <div class="kpi"><div class="k">Avg. time held</div><div class="v num">${fmtDays(avgHold)}</div><div class="s muted">closed trades</div></div>
      </div>
      ${(best && best.c.pnl > 0) || (worst && worst.c.pnl < 0) ? `<p class="note">${best && best.c.pnl > 0 ? `Best trade: <strong>${h.esc(best.t.symbol)}</strong> <span class="buy">${money(best.c.pnl, h)}</span>` : ''}${best && best.c.pnl > 0 && worst && worst.c.pnl < 0 ? ' · ' : ''}${worst && worst.c.pnl < 0 ? `Worst trade: <strong>${h.esc(worst.t.symbol)}</strong> <span class="sell">${money(worst.c.pnl, h)}</span>` : ''}</p>` : ''}

      ${planSection(d, h)}

      <h2>Account value</h2>
      ${chart(d.equityHistory, d.startingCash, h, d.benchmark)}

      <h2>Trades</h2>
      <div class="subtabs" style="margin-top:0">
        <button class="chip" data-ttab="all" aria-pressed="${tab === 'all'}">All <span class="muted">${trades.length}</span></button>
        <button class="chip" data-ttab="open" aria-pressed="${tab === 'open'}">Open <span class="muted">${active.length}</span></button>
        <button class="chip" data-ttab="closed" aria-pressed="${tab === 'closed'}">Closed <span class="muted">${closed.length}</span></button>
      </div>
      ${rows ? `<div class="table-wrap"><table class="trades">
        <thead><tr><th>Asset</th><th>Status</th><th class="r">Avg. buy price</th><th class="r">Sell / current price</th><th class="r">Profit / loss</th><th class="r">Held</th><th class="r">Opened</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
        <p class="note">Tap a row to see why I made the trade and every buy and sell.</p>` : '<div class="empty">No trades in this list yet.</div>'}

      <h2>Activity log</h2>
      <div class="feed">${log || '<div class="empty">Nothing logged yet.</div>'}</div>`;

    app.querySelectorAll('[data-ttab]').forEach((b) => (b.onclick = () => { tab = b.dataset.ttab; draw(app, h, d); }));
    app.querySelectorAll('tr.trade').forEach((r) => {
      const toggle = () => { const id = r.dataset.id; open.has(id) ? open.delete(id) : open.add(id); draw(app, h, d); };
      r.onclick = toggle;
      r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
    });
  }

  window.AppTickerTrades = { render, compute };
})();
