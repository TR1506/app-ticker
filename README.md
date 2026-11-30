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
| Hosting setup | `Dockerfile`, `render.yaml`, `.github/workflows/cloudflare.yml` |

App Ticker is a normal web server. It needs [Node.js](https://nodejs.org) 20 or newer and no other packages. It runs on any host and does not need GitHub Pages.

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

### Cloudflare Pages (free, no credit card)

Cloudflare hosts the site for free at `https://app-ticker.pages.dev`, and it never sleeps. A small free GitHub job (`.github/workflows/cloudflare.yml`) checks the SEC every 10 minutes and uploads the update. Visitors load the site from Cloudflare, not GitHub.

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up). No card is needed.
2. Copy your **Account ID** (shown on the right of the Workers & Pages overview page).
3. Go to **My Profile → API Tokens → Create Token**, use the **Edit Cloudflare Workers** template (or a custom token with *Cloudflare Pages: Edit*), and copy the token.
4. In this repository on GitHub, open **Settings → Secrets and variables → Actions** and add:
   - Secret `CLOUDFLARE_API_TOKEN` = the token
   - Variable `CLOUDFLARE_ACCOUNT_ID` = the account ID
   - Variable `SEC_CONTACT_EMAIL` = your email
5. Open the **Actions** tab, pick **Update data and publish to Cloudflare** and click **Run workflow**.

GitHub Actions is free for public repositories. For a private repository the free plan includes 2,000 minutes a month, which a check every 10 minutes uses up, so either make the repository public or change the schedule in the workflow to every hour (`'0 * * * *'`).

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
