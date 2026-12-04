"""Terminal brief: OpenBB research on every holding and watchlist symbol.

Gives the trading task the same data as the user's OpenBB terminal, in one
plain-text report: market backdrop (indices, VIX, rates, yield curve) and, for
each symbol, trend, volatility-based stop distances, valuation, insider trades
and recent headlines.

Setup (once per session):  pip install -q openbb openbb-yfinance
Run:                       python scripts/terminal_brief.py            # held + watchlist
                           python scripts/terminal_brief.py NVDA AMD   # plus extra symbols
Every section is best-effort: if a data source fails, the brief says so and carries on.
"""
import contextlib
import io
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import pandas as pd
from openbb import obb

YF = obb.yfinance
ROOT = Path(__file__).resolve().parent.parent
MARKET = {"^GSPC": "S&P 500", "^IXIC": "Nasdaq", "^RUT": "Russell 2000", "^VIX": "VIX",
          "^TNX": "US 10Y yield", "CL=F": "WTI crude", "GC=F": "Gold", "DX-Y.NYB": "US dollar index",
          "BTC-USD": "Bitcoin"}


def retry(fn, tries=3):
    """Yahoo throttles bursts of requests; wait and try again before giving up."""
    for i in range(tries):
        try:
            df = fn().to_df()
            if len(df):
                return df
            raise ValueError("empty result")
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(2 + 3 * i)


def yf_symbol(s):
    """Alpaca style (BTC/USD) -> Yahoo style (BTC-USD)."""
    return s.replace("/", "-").upper()


def is_crypto(s):
    return "/" in s or s.upper().endswith("-USD")


def symbols_from_record():
    try:
        d = json.loads((ROOT / "public" / "trading.json").read_text(encoding="utf-8"))
    except Exception:
        return [], []
    held = [t["symbol"] for t in d.get("trades", []) if t.get("status") != "closed"]
    watch = [w["symbol"] for w in (d.get("plan") or {}).get("watchlist", [])]
    return held, [w for w in watch if w not in held]


def pct(a, b):
    return (a / b - 1) * 100 if a is not None and b else None


def f(v, d=2, suffix=""):
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return "n/a"
    return f"{v:+.{d}f}{suffix}" if suffix == "%" else f"{v:,.{d}f}{suffix}"


def market():
    out = ["## Market backdrop"]
    try:
        start = (date.today() - timedelta(days=40)).isoformat()
        for sym, name in MARKET.items():
            try:
                h = retry(lambda: YF.equity.price.historical(sym, start_date=start))["close"].dropna()
                last = float(h.iloc[-1])
                out.append(f"- {name}: {f(last)} | 1d {f(pct(last, h.iloc[-2]), suffix='%')} | "
                           f"1w {f(pct(last, h.iloc[-6]) if len(h) > 5 else None, suffix='%')} | "
                           f"1m {f(pct(last, h.iloc[0]), suffix='%')}")
            except Exception as e:
                out.append(f"- {name}: unavailable ({type(e).__name__})")
    except Exception as e:
        out.append(f"- unavailable: {e}")
    try:
        c = obb.federal_reserve.yield_curve().to_df().reset_index()
        r = {row["maturity"]: row["rate"] * (100 if abs(row["rate"]) < 1 else 1) for _, row in c.iterrows()}
        y2, y10, m3 = r.get("year_2"), r.get("year_10"), r.get("month_3")
        shape = "normal (upward)" if y2 is not None and y10 is not None and y10 > y2 else "INVERTED (2Y above 10Y)"
        out.append(f"- Treasury curve ({str(c['date'].iloc[0])[:10]}): 3M {f(m3)}% | 2Y {f(y2)}% | 10Y {f(y10)}% "
                   f"| 10Y-2Y {f((y10 or 0) - (y2 or 0))} pts, {shape}")
    except Exception as e:
        out.append(f"- Treasury curve unavailable ({type(e).__name__})")
    return "\n".join(out)


def symbol_brief(sym, tag):
    ys = yf_symbol(sym)
    lines = [f"### {sym} ({tag})"]
    # Trend and volatility from one year of daily bars.
    try:
        start = (date.today() - timedelta(days=400)).isoformat()
        h = retry(lambda: YF.equity.price.historical(ys, start_date=start))
        c, hi, lo = h["close"].astype(float), h["high"].astype(float), h["low"].astype(float)
        last = float(c.iloc[-1])
        ma50, ma200 = c.tail(50).mean(), c.tail(200).mean() if len(c) >= 200 else None
        tr = pd.concat([hi - lo, (hi - c.shift()).abs(), (lo - c.shift()).abs()], axis=1).max(axis=1)
        atr = float(tr.tail(14).mean())
        y = c.tail(252)
        ret = lambda n: pct(last, float(c.iloc[-n - 1])) if len(c) > n else None
        trend = ("uptrend (above 50d and 200d)" if ma200 and last > ma50 > ma200 else
                 "downtrend (below 50d and 200d)" if ma200 and last < ma50 < ma200 else "mixed")
        lines += [
            f"- Price {f(last)} | 1d {f(ret(1), suffix='%')} | 1w {f(ret(5), suffix='%')} | 1m {f(ret(21), suffix='%')} "
            f"| 3m {f(ret(63), suffix='%')} | 1y {f(ret(252), suffix='%')}",
            f"- Trend: {trend}; 50d avg {f(ma50)} ({f(pct(last, ma50), suffix='%')}), "
            f"200d avg {f(ma200)} ({f(pct(last, ma200), suffix='%')})",
            f"- 52w range {f(float(y.min()))} to {f(float(y.max()))}; {f(pct(last, float(y.max())), suffix='%')} from the high",
            f"- Volatility: 14d ATR {f(atr)} ({f(atr / last * 100, 1)}% of price). "
            f"Stop at 2x ATR = {f(last - 2 * atr)}, 3x ATR = {f(last - 3 * atr)}; "
            f"volume today {f(float(h['volume'].iloc[-1]) / max(float(h['volume'].tail(50).mean()), 1), 1)}x its 50d average",
        ]
    except Exception as e:
        lines.append(f"- Price history unavailable ({type(e).__name__}: {str(e)[:120]})")
    if not is_crypto(sym):
        try:
            m = retry(lambda: YF.equity.fundamental.metrics(ys)).iloc[0].to_dict()
            g = lambda k: m.get(k) if m.get(k) is not None and not pd.isna(m.get(k)) else None
            mc = g("market_cap")
            ratio = lambda k: f(g(k) * 100, 1, "%") if g(k) is not None else "n/a"
            lines.append(
                f"- Valuation: mkt cap {f(mc / 1e9, 1) + 'B' if mc else 'n/a'} | P/E {f(g('pe_ratio'), 1)} | fwd P/E {f(g('forward_pe'), 1)} "
                f"| revenue growth {ratio('revenue_growth')} | profit margin {ratio('profit_margin')} "
                f"| debt/equity {f(g('debt_to_equity'), 1)}")
        except Exception as e:
            lines.append(f"- Valuation unavailable ({type(e).__name__})")
        try:
            ins = obb.sec.insider_trading(ys, limit=40).to_df()
            cutoff = pd.Timestamp(date.today() - timedelta(days=90))
            ins = ins[pd.to_datetime(ins["filing_date"]) >= cutoff]
            tt = ins["transaction_type"].astype(str).str.lower()
            val = (ins["securities_transacted"].astype(float) * ins["transaction_price"].astype(float)).fillna(0)
            is_buy = tt.str.startswith("open market or private purchase")  # ignores grants, awards, option exercises
            is_sell = tt.str.startswith("open market or private sale")
            buys, sells = val[is_buy], val[is_sell]
            # Tiny same-day buys by many staff are usually a company stock plan, not conviction:
            # only count insiders who put in $25K or more.
            per_buyer = buys.groupby(ins.loc[is_buy, "owner_name"]).sum()
            big = per_buyer[per_buyer >= 25_000]
            lines.append(f"- Insiders (SEC Form 4, 90d): {len(big)} insider(s) bought $25K+ (total ${f(big.sum() / 1e6, 2)}M); "
                         f"all open-market buys ${f(buys.sum() / 1e6, 2)}M vs sales ${f(sells.sum() / 1e6, 2)}M")
        except Exception as e:
            lines.append(f"- Insider data unavailable ({type(e).__name__})")
    try:
        n = retry(lambda: YF.news(symbol=ys)).reset_index().sort_values("date", ascending=False).head(4)
        for _, r in n.iterrows():
            lines.append(f"- News {str(r['date'])[:16]}: {r['title']}")
    except Exception as e:
        lines.append(f"- News unavailable ({type(e).__name__})")
    return "\n".join(lines)


def main():
    held, watch = symbols_from_record()
    extra = [s for s in sys.argv[1:] if s not in held + watch]
    jobs = [(s, "held") for s in held] + [(s, "watchlist") for s in watch] + [(s, "requested") for s in extra]
    # Data libraries print download progress; keep it out of the report.
    with contextlib.redirect_stdout(io.StringIO()), ThreadPoolExecutor(max_workers=4) as ex:
        mkt = ex.submit(market)
        parts = list(ex.map(lambda j: symbol_brief(*j), jobs))
    print(f"# Terminal brief (OpenBB) - {date.today().isoformat()}\n")
    print(mkt.result(), "\n")
    print("## Symbols\n")
    print("\n\n".join(parts) if parts else "No symbols found in public/trading.json.")


if __name__ == "__main__":
    main()
