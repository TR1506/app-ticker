# App Ticker

A website that shows what **Citadel** and 10 other big hedge funds buy and sell, using the official filings they send to the U.S. SEC.

- **Live feed:** every new filing, usually within minutes of it going public
  - **Bought / Sold:** Form 4 (within 2 business days of a trade, when the fund owns 10%+ of a company)
  - **New stake:** Schedule 13D / 13G (the fund crossed 5% of a company)
  - **Portfolio:** 13F (the fund's full stock list, every quarter)
- **Funds:** each fund's latest quarter: new buys, positions added to, trimmed and sold out, and its biggest holdings

Funds tracked: Citadel, Bridgewater, Renaissance, Berkshire Hathaway, Millennium, Two Sigma, Point72, Pershing Square, Elliott, Tiger Global and D. E. Shaw. To add or remove one, edit `funds.json`.

> Funds are not required to report trades in real time, so no one can show them live. This app is as fast as the public data allows.

## How it's built

| Part | File |
|---|---|
| Fund list | `funds.json` |
| Web server: serves the site and re-checks the SEC every 10 minutes | `server.mjs` |
| Reads SEC filings and writes the data files | `scripts/fetch-sec.mjs` |
| The website | `public/index.html`, `public/app.js`, `public/style.css` |
| Runs the update every 10 minutes and publishes the site | `.github/workflows/update.yml` |

There are no other packages to install. It only needs [Node.js](https://nodejs.org) 20 or newer.

## Running it on your own computer

```bash
npm start
```

Then open http://localhost:8080. The server downloads the latest filings when it starts (about a minute; the page fills in by itself) and again every 10 minutes. Use `npm run serve` to start it without downloading.

Settings, all optional:

| Variable | What it does |
|---|---|
| `PORT` | Port to listen on (default `8080`) |
| `SEC_CONTACT_EMAIL` | Your email. The SEC asks programs that read its data to give a contact address |
| `UPDATE_MINUTES` | How often to check the SEC (default `10`) |

`/healthz` reports whether the server is up and when the data was last updated.

## Putting it online (GitHub Pages)

1. In the repository on GitHub, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Go to **Settings → Secrets and variables → Actions → Variables** and add a variable named `SEC_CONTACT_EMAIL` set to your email. The SEC asks programs that read its data to give a contact address.
3. Go to the **Actions** tab, pick **Update data and publish site** and click **Run workflow**.

The site will be at `https://tr1506.github.io/app-ticker/` and updates itself every 10 minutes (`.github/workflows/update.yml`). GitHub Pages is free for public repositories.
