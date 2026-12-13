import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { loadConfig } from './lib/config.js';
import { getWeather } from './lib/weather.js';
import { createHue } from './lib/hue.js';

const config = loadConfig();
const hue = createHue(config.hue);
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 10_000) throw new Error('body too large');
  }
  return data ? JSON.parse(data) : {};
}

async function handleApi(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/weather') {
    if (!config.location) return sendJson(res, 500, { error: 'config.json に location を設定してください' });
    return sendJson(res, 200, await getWeather(config.location));
  }
  if (req.method === 'GET' && url.pathname === '/api/hue') {
    return sendJson(res, 200, { mock: hue.mock, configured: hue.configured, rooms: await hue.list() });
  }
  const scene = url.pathname.match(/^\/api\/hue\/scene\/([0-9a-f-]{36})$/i);
  if (req.method === 'POST' && scene) {
    await hue.recall(scene[1]);
    return sendJson(res, 200, { ok: true });
  }
  const m = url.pathname.match(/^\/api\/hue\/(light|group)\/([0-9a-f-]{36})$/i);
  if (req.method === 'PUT' && m) {
    await hue.set(m[1].toLowerCase(), m[2], await readBody(req));
    return sendJson(res, 200, { ok: true });
  }
  sendJson(res, 404, { error: 'not found' });
}

async function serveStatic(req, res, url) {
  const rel = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await serveStatic(req, res, url);
  } catch (err) {
    console.error(`[${req.method} ${url.pathname}]`, err.message);
    if (!res.headersSent) sendJson(res, 502, { error: err.message });
  }
});

const port = Number(process.env.PORT) || config.port;
server.listen(port, config.host, () => {
  console.log(`homedash: http://localhost:${port}`);
  if (config.host === '0.0.0.0') {
    for (const addrs of Object.values(os.networkInterfaces())) {
      for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`          http://${a.address}:${port}`);
    }
  }
  console.log(hue.mock ? 'Hue: 架空データ（HUE_MOCK=1）' : hue.configured ? `Hue: ${config.hue.bridgeIp}` : 'Hue: 未接続（npm run pair で接続）');
});
