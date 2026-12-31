// armeniabot module: live rooms for the YAML creator (yaml.armeniabot.com).
//
// It doesn't open a port of its own. It answers only addresses that start with /yaml-rooms on the web
// server the bot already runs (play.armeniabot.com); every other request goes to the bot exactly as before.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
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

/**
 * Answers /yaml-rooms on every web server in this process, http or https, and leaves everything else alone.
 * It doesn't matter whether a server was started before or after this runs. Returns the servers it's on and how to undo it.
 */
export function hook(handler) {
  const servers = new Set(), undo = [];
  const answer = (emit) => function emitWithRooms(event, req, ...rest) {
    if (event === 'listening') take(this);
    if (event === 'close') servers.delete(this);
    if (event === 'request' && mine(req)) { handler.request(req, rest[0]); return true; }
    if (event === 'upgrade' && mine(req)) { handler.upgrade(req, rest[0], rest[1]); return true; }
    return emit.call(this, event, req, ...rest);
  };
  function take(server) {
    if (servers.has(server)) return;
    servers.add(server);
    // Node only offers WebSocket requests to servers that listen for them.
    if (server.listenerCount('upgrade') === 0) server.on('upgrade', (req, socket) => { if (!mine(req)) socket.destroy(); });
  }
  const patched = new Set();
  function patch(target) {
    const own = Object.hasOwn(target, 'emit'), before = target.emit, after = answer(before);
    target.emit = after; patched.add(after);
    undo.push(() => { if (own) target.emit = before; else delete target.emit; });
  }
  // https servers are not a kind of http server in Node, so each needs its own.
  patch(http.Server.prototype);
  patch(https.Server.prototype);
  // The ones that are already running, whatever they're made of.
  for (const server of process._getActiveHandles?.() ?? []) {
    if (!(server instanceof net.Server) || server.listenerCount('request') === 0) continue;
    if (!patched.has(server.emit)) patch(server);
    take(server);
  }
  return { servers, stop() { for (const back of undo.reverse()) back(); } };
}

/** Asks a server for /yaml-rooms/status, the way a visitor would. */
const works = (server) => new Promise((resolve) => {
  const at = server.address();
  if (!at?.port) { resolve(false); return; }
  const secure = !(server instanceof http.Server);
  // It only ever calls this same process, so its certificate doesn't have to match.
  const req = (secure ? https : http).get({ host: at.family === 'IPv6' && at.address !== '::' ? at.address : '127.0.0.1', port: at.port, path: `${PREFIX}/status`, timeout: 5000, ...(secure ? { rejectUnauthorized: false } : {}) }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (chunk) => { text += chunk; }).on('end', () => resolve(text.startsWith('{"ok":true')));
  });
  req.on('timeout', () => req.destroy()).on('error', () => resolve(false));
});

/** Says in the console whether the rooms can really be reached, so nobody has to guess. */
async function report(servers) {
  const good = [], bad = [];
  for (const server of servers) (await works(server) ? good : bad).push(`port ${server.address()?.port ?? '?'} (${server instanceof http.Server ? 'http' : 'https'})`);
  if (good.length) console.log(`[yaml-rooms] checked: working on ${good.join(', ')}`);
  if (bad.length) console.warn(`[yaml-rooms] checked: NOT answering on ${bad.join(', ')}`);
  if (servers.size) return;
  const others = (process._getActiveHandles?.() ?? []).map((h) => h.spawnargs).filter(Boolean).map((a) => path.basename(a.find((x, i) => i && /\.[cm]?js$/.test(x)) ?? a[0]));
  console.warn(`[yaml-rooms] checked: NO web server found inside the bot, so rooms can't be reached.${others.length ? ` Other programs the bot started: ${others.join(', ')}` : ''}`);
}

export const name = 'yaml-rooms';
export const intents = [];
export const commands = [];
export async function init(ctx) {
  const handler = createHandler({ dir: path.join(ctx.dataDir, 'rooms') });
  const { servers } = hook(handler);
  process.once('exit', () => handler.close());
  console.log('[yaml-rooms] loaded, checking in 20 seconds that it can be reached');
  setTimeout(() => { report(servers).catch((error) => console.warn('[yaml-rooms] check failed:', error.message)); }, 20000).unref();
}
