// App Ticker web server.
//
// Serves the website and keeps its data fresh on its own: it downloads the
// latest SEC filings when it starts and again every UPDATE_MINUTES (default
// 10). Run it on any host that runs Node.js 20+ or Docker.
//
//   npm start            then open http://localhost:8080
//
// Settings (environment variables):
//   PORT               port to listen on (default 8080)
//   SEC_CONTACT_EMAIL  your email; the SEC asks programs that read its data for one
//   UPDATE_MINUTES     how often to check the SEC (default 10, 0 = never)
//   NO_UPDATE=1        serve the data already on disk without downloading

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 8080;
const UPDATE_MINUTES = process.env.NO_UPDATE ? 0 : Number(process.env.UPDATE_MINUTES ?? 10);
const BUILD = (process.env.RENDER_GIT_COMMIT || process.env.SOURCE_VERSION || Date.now().toString(36)).slice(0, 7);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt']);

// ------------------------------------------------------------ data updates

const updater = { running: false, lastStart: null, lastFinish: null, lastOk: null, lastError: null };

function runUpdate() {
  if (updater.running) return;
  updater.running = true;
  updater.lastStart = new Date().toISOString();
  console.log(`[update] checking the SEC for new filings…`);
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'fetch-sec.mjs')], { cwd: ROOT, stdio: 'inherit', env: process.env });
  const done = (ok, msg) => {
    updater.running = false;
    updater.lastFinish = new Date().toISOString();
    if (ok) { updater.lastOk = updater.lastFinish; updater.lastError = null; } else updater.lastError = msg;
    console.log(`[update] ${ok ? 'done' : `failed: ${msg}`}`);
  };
  child.on('error', (err) => done(false, err.message));
  child.on('exit', (code) => done(code === 0, `exit code ${code}`));
}

// ------------------------------------------------------------ web server

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
};

function send(req, res, status, body, type, cache) {
  const headers = { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': cache, Vary: 'Accept-Encoding' };
  if (body.length > 1024 && COMPRESSIBLE.has(path.extname(req.filePath || '.html')) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    body = gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
  }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }

  if (urlPath === '/healthz') {
    send(req, res, 200, Buffer.from(JSON.stringify({ ok: true, build: BUILD, update: updater })), TYPES['.json'], 'no-store');
    return;
  }

  const file = path.join(PUBLIC, urlPath.endsWith('/') ? urlPath + 'index.html' : urlPath);
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403).end(); return; }
  req.filePath = file;
  const ext = path.extname(file);
  try {
    if (!(await stat(file)).isFile()) throw new Error('not a file');
    let body = await readFile(file);
    let cache;
    if (ext === '.html') {
      body = Buffer.from(body.toString('utf8').replaceAll('__BUILD__', BUILD));
      cache = 'no-cache';
    } else if (file.startsWith(path.join(PUBLIC, 'data') + path.sep) || ext === '.json') {
      cache = 'no-cache'; // data changes every few minutes
    } else {
      cache = 'public, max-age=31536000, immutable'; // links carry ?v=<build>
    }
    send(req, res, 200, body, TYPES[ext] || 'application/octet-stream', cache);
  } catch {
    const missingData = urlPath.startsWith('/data/');
    send(req, res, missingData ? 503 : 404, Buffer.from(missingData ? 'Data is still loading' : 'Not found'), 'text/plain; charset=utf-8', 'no-store');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`App Ticker running at http://localhost:${PORT}`);
  if (UPDATE_MINUTES > 0) {
    runUpdate();
    setInterval(runUpdate, UPDATE_MINUTES * 60 * 1000).unref();
  }
});

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
