// armeniabot module: live rooms for the YAML creator (yaml.armeniabot.com).
//
// It doesn't open a port of its own. It answers only addresses that start with /yaml-rooms on the web
// server the bot already runs (play.armeniabot.com); every other request goes to the bot exactly as before.
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRooms } from './rooms.src.js';

const PREFIX = '/yaml-rooms';
const SITE = (process.env.YAML_SITE || 'https://yaml.armeniabot.com').replace(/\/+$/, '');
const ORIGINS = [SITE, 'https://benpaq.github.io', 'https://app.yaml-creator.example', /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const FILE_HOSTS = new Set(['github.com', 'gitlab.com', 'codeberg.org']);
const MAX_FILE = 80 * 1024 * 1024;

export function createHandler({ dir, log = console, site = SITE, origins = ORIGINS }) {
  const rooms = createRooms({ dir, log, origins });
  const lists = new Map(), downloads = new Map();
  const okOrigin = (origin) => origins.find((o) => (o instanceof RegExp ? o.test(origin) : o === origin));

  function reply(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  }

  async function releases(id) {
    const kept = lists.get(id);
    if (kept && Date.now() - kept.at < 600000) return kept.list;
    const response = await fetch(`${site}/data/versions/${encodeURIComponent(id)}.json`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const list = await response.json();
    if (lists.size > 500) lists.clear();
    lists.set(id, { at: Date.now(), list });
    return list;
  }

  // Browsers aren't allowed to fetch release files from GitHub for a zip, so the page asks here.
  // Only files on the site's own version list are served, never an address the visitor picks.
  async function apworld(req, res, headers, id, sha) {
    const who = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress), hour = Math.floor(Date.now() / 3600000), key = `${hour} ${who}`;
    if (downloads.size > 5000) downloads.clear();
    downloads.set(key, (downloads.get(key) || 0) + 1);
    if (downloads.get(key) > 200) return reply(res, 429, { error: 'Too many downloads. Try again in an hour.' }, headers);
    const release = (await releases(id))?.find((r) => r.sha256 === sha);
    if (!release) return reply(res, 404, { error: 'That file is not on the list.' }, headers);
    const url = new URL(release.url);
    if (url.protocol !== 'https:' || !FILE_HOSTS.has(url.hostname)) return reply(res, 403, { error: 'That host is not allowed.' }, headers);
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    const size = Number(response.headers.get('content-length') || 0);
    if (!response.ok || !response.body || size > MAX_FILE) return reply(res, 502, { error: 'The file could not be downloaded.' }, headers);
    res.writeHead(200, { ...headers, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=86400', ...(size ? { 'Content-Length': size } : {}) });
    let sent = 0;
    const stream = Readable.fromWeb(response.body);
    stream.on('data', (chunk) => { sent += chunk.length; if (sent > MAX_FILE) stream.destroy(new Error('too big')); });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  function request(req, res) {
    const origin = req.headers.origin, headers = { Vary: 'Origin', 'X-Content-Type-Options': 'nosniff', ...(origin && okOrigin(origin) ? { 'Access-Control-Allow-Origin': origin } : {}) };
    if (req.method === 'OPTIONS') { res.writeHead(204, headers); return res.end(); }
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, { error: 'Not allowed' }, headers);
    const where = req.url.split('?')[0].slice(PREFIX.length).replace(/\/+$/, '');
    if (where === '' || where === '/status') return reply(res, 200, { ok: true, ...rooms.stats() }, { ...headers, 'Cache-Control': 'no-store' });
    const match = where.match(/^\/apworld\/([\w.+-]{1,120})\/([0-9a-f]{64})$/);
    if (match) return apworld(req, res, headers, match[1], match[2]).catch((error) => { log.error('[yaml-rooms]', error.message); if (!res.headersSent) reply(res, 502, { error: 'The file could not be downloaded.' }, headers); else res.destroy(); });
    return reply(res, 404, { error: 'Not found' }, headers);
  }
  return { request, upgrade: rooms.upgrade, rooms, close: rooms.close };
}

const mine = (req) => typeof req?.url === 'string' && (req.url === PREFIX || /^\/yaml-rooms[/?]/.test(req.url));

/** Answers /yaml-rooms on every web server in this process, and leaves everything else alone. */
export function hook(handler) {
  const original = http.Server.prototype.emit;
  const ready = new WeakSet();
  http.Server.prototype.emit = function emit(event, req, ...rest) {
    if (event === 'listening' && !ready.has(this)) {
      // Node only offers WebSocket requests to servers that listen for them.
      ready.add(this);
      if (this.listenerCount('upgrade') === 0) this.on('upgrade', (r, socket) => { if (!mine(r)) socket.destroy(); });
    }
    if (event === 'request' && mine(req)) { handler.request(req, rest[0]); return true; }
    if (event === 'upgrade' && mine(req)) { handler.upgrade(req, rest[0], rest[1]); return true; }
    return original.call(this, event, req, ...rest);
  };
  return () => { http.Server.prototype.emit = original; };
}

export const name = 'yaml-rooms';
export const intents = [];
export const commands = [];
export async function init(ctx) {
  const handler = createHandler({ dir: path.join(ctx.dataDir, 'rooms') });
  hook(handler);
  const stop = () => handler.close();
  process.once('exit', stop);
  console.log(`[yaml-rooms] ready at ${PREFIX} on the bot's web server`);
}
