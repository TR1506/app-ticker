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
| Hosting setup | `Dockerfile`, `render.yaml` |

App Ticker is a normal web server. It needs [Node.js](https://nodejs.org) 20 or newer and no other packages. It does not depend on GitHub to run: GitHub only stores the code.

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

## Putting it online

### Render (easiest)

1. Sign in at [render.com](https://render.com) with your GitHub account.
2. Click **New → Blueprint** and pick this repository. Render reads `render.yaml`.
3. When asked, enter your email for `SEC_CONTACT_EMAIL`, then click **Apply**.

The site is live at `https://app-ticker-xxxx.onrender.com` within a few minutes, and redeploys by itself whenever the `main` branch changes. The blueprint uses Render's **free** plan, so it costs nothing and Render doesn't ask for a card. On the free plan the site goes to sleep after 15 minutes with no visitors. The next visit wakes it in under a minute, and it downloads fresh filings as it starts.

### Any other host (Docker)

The `Dockerfile` runs on Fly.io, Railway, DigitalOcean, a VPS or any host that runs containers:

```bash
docker build -t app-ticker .
```

```bash
docker run -d -p 80:8080 -e SEC_CONTACT_EMAIL=you@example.com --restart unless-stopped app-ticker
```

### Your own domain

Buy a domain (for example from Cloudflare or Namecheap), add it in your host's settings (on Render: the service's **Settings → Custom Domains**), and create the DNS record the host shows you. Render and most hosts set up HTTPS for free.
