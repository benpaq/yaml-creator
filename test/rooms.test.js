import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import WebSocket, { WebSocketServer } from 'ws';

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-'));
let server, port, sheet, early = {};

// A stand-in for the bot: its own pages, its own WebSocket, and the module loaded the way moduleLoader does it.
before(async () => {
  const mod = require('../dist/bot-module/modules/yaml-rooms/index.js');
  assert.equal(mod.name, 'yaml-rooms');
  sheet = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(q.url === '/data/versions/demo.json' ? JSON.stringify([{ v: '1', url: 'http://169.254.169.254/secret', sha256: 'a'.repeat(64) }]) : '[]'); });
  server = http.createServer((req, res) => res.end(`bot ${req.url}`));
  const own = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => own.handleUpgrade(req, socket, head, (ws) => ws.send(`bot socket ${req.url}`)));
  // Two more that are already running when the module loads, like a bot whose web module comes first in modules.json.
  const pages = (req, res) => res.end(`bot ${req.url}`);
  early.http = http.createServer(pages);
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=localhost'], { env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  if (made.status === 0) early.https = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, pages);
  for (const s of Object.values(early)) await new Promise((r) => s.listen(0, r));
  await mod.init({ dataDir: dir });
  await new Promise((r) => server.listen(0, r));
  port = server.address().port;
});
after(() => { server.close(); for (const s of Object.values(early)) s.close(); setTimeout(() => process.exit(), 100).unref(); });

const url = () => `ws://127.0.0.1:${port}/yaml-rooms`;
function person(hello, origin) {
  const ws = new WebSocket(url(), origin ? { origin } : {});
  const box = [], waiting = [];
  ws.on('message', (d) => { const m = JSON.parse(d); const i = waiting.findIndex((w) => w.t === m.t); if (i >= 0) waiting.splice(i, 1)[0].done(m); else box.push(m); });
  const me = {
    ws, send: (m) => ws.send(JSON.stringify(m)),
    next: (t) => { const i = box.findIndex((m) => m.t === t); if (i >= 0) return Promise.resolve(box.splice(i, 1)[0]); return new Promise((done, no) => { waiting.push({ t, done }); setTimeout(() => no(new Error(`no ${t}`)), 3000).unref(); }); },
    quiet: async (t) => { await new Promise((r) => setTimeout(r, 120)); return !box.some((m) => m.t === t); },
  };
  ws.on('open', () => hello && me.send(hello));
  return me;
}
const S = (x) => x.repeat(20);
const seed = { name: 'Friday', defs: {}, players: { a1: { game: 'Stardew Valley', name: 'Ben', opts: { goal: 'legend' }, src: {} } } };

test("the bot's own pages and sockets still work", async () => {
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/crystal/x`)).text(), 'bot /crystal/x');
  const ws = new WebSocket(`ws://127.0.0.1:${port}/coop`);
  assert.equal(String((await new Promise((r) => ws.once('message', (m) => r(m))))), 'bot socket /coop');
  ws.close();
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/yaml-roomsX`)).text(), 'bot /yaml-roomsX');
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/yaml-rooms/status`)).json()).ok, true);
});

test('two people see each other, their changes and their cursors', async () => {
  const host = person({ t: 'create', n: 'Ben', secret: S('h'), doc: seed });
  const room = await host.next('room');
  assert.match(room.code, /^[a-z]+-[a-z]+-[a-z0-9]{5}$/);
  assert.equal(room.you.host, true);
  assert.equal(room.doc.players.a1.by, room.you.id);
  const guest = person({ t: 'join', code: room.code, n: 'Zach', secret: S('g') });
  const seen = await guest.next('room');
  assert.equal(seen.doc.players.a1.opts.goal, 'legend');
  assert.equal((await host.next('join')).who.n, 'Zach');
  assert.notEqual(seen.you.c, room.you.c);
  guest.send({ t: 'ops', n: 1, ops: [{ t: 'opt', p: 'a1', o: 'cropsanity', v: 'disabled' }] });
  const got = await host.next('ops');
  assert.deepEqual(got.ops, [{ t: 'opt', p: 'a1', o: 'cropsanity', v: 'disabled' }]);
  assert.equal(got.by, seen.you.id);
  assert.equal((await guest.next('ack')).seq, 1);
  guest.send({ t: 'at', v: 'options', p: 'a1', a: 'opt:goal', x: 0.5, y: 0.2 });
  assert.equal((await host.next('at')).at.a, 'opt:goal');
  guest.ws.close();
  assert.equal((await host.next('leave')).id, seen.you.id);
  host.ws.close();
});

test('people can only change their own games when that is on', async () => {
  const host = person({ t: 'create', n: 'Ben', secret: S('i'), doc: seed });
  const { code } = await host.next('room');
  const guest = person({ t: 'join', code, n: 'Zach', secret: S('j') });
  const g = await guest.next('room');
  host.send({ t: 'ops', n: 1, ops: [{ t: 'own', v: true }] });
  await guest.next('ops');
  guest.send({ t: 'ops', n: 1, ops: [{ t: 'opt', p: 'a1', o: 'goal', v: 'x' }] });
  const no = await guest.next('ack');
  assert.equal(no.refused, 'own');
  assert.equal(no.doc.players.a1.opts.goal, 'legend');
  guest.send({ t: 'ops', n: 2, ops: [{ t: 'own', v: false }] });
  assert.equal((await guest.next('ack')).refused, 'own');
  // Claiming somebody else's id doesn't work: the server decides who added a game.
  guest.send({ t: 'ops', n: 3, ops: [{ t: 'add', p: 'z1', d: { game: 'Hollow Knight', name: 'Zach', by: 'somebody', opts: {} } }, { t: 'opt', p: 'z1', o: 'RandomizeGrubs', v: true }] });
  const mine = await guest.next('ack');
  assert.equal(mine.refused, undefined);
  const ops = await host.next('ops');
  assert.equal(ops.ops[0].d.by, g.you.id);
  host.send({ t: 'ops', n: 2, ops: [{ t: 'opt', p: 'z1', o: 'RandomizeGrubs' }] });
  assert.equal((await host.next('ack')).refused, undefined); // the first ack
  host.ws.close(); guest.ws.close();
});

test('bad input is refused and never reaches the others', async () => {
  const host = person({ t: 'create', n: '<img src=x>', secret: S('k'), doc: { ...seed, players: { ...seed.players, __proto__x: { game: 5 } } } });
  const room = await host.next('room');
  assert.deepEqual(Object.keys(room.doc.players), ['a1']);
  const guest = person({ t: 'join', code: room.code, n: 'G', secret: S('l') });
  await guest.next('room');
  const nasty = [{ t: 'opt', p: '__proto__', o: 'a', v: 1 }, { t: 'opt', p: 'a1', o: '__proto__', v: { polluted: 1 } }, { t: 'opt', p: 'a1', o: 'x', v: 'y'.repeat(70000) }, { t: 'add', p: 'b', d: { game: {}, name: 1 } }, { t: 'set', p: 'a1', k: 'by', v: 'me' }, { t: 'nope' }, null, 5];
  guest.send({ t: 'ops', n: 1, ops: nasty });
  assert.equal((await guest.next('ack')).refused, 'bad');
  assert.equal(await host.quiet('ops'), true);
  assert.equal({}.polluted, undefined);
  host.ws.close(); guest.ws.close();
});

test('a room survives a restart, and a wrong code says so', async () => {
  const host = person({ t: 'create', n: 'Ben', secret: S('m'), doc: seed });
  const { code } = await host.next('room');
  host.send({ t: 'ops', n: 1, ops: [{ t: 'name', v: 'Saved' }] });
  await host.next('ack');
  await new Promise((r) => setTimeout(r, 5300));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'rooms', `${code}.json`))).doc.name, 'Saved');
  const lost = person({ t: 'join', code: 'coral-otter-zzzzz', n: 'x', secret: S('n') });
  assert.equal((await lost.next('error')).code, 'missing');
  const sneaky = person({ t: 'join', code: '../../etc/passwd', n: 'x', secret: S('n') });
  assert.equal((await sneaky.next('error')).code, 'missing');
  host.ws.close(); lost.ws.close(); sneaky.ws.close();
});

test('other websites are turned away', async () => {
  const bad = new WebSocket(url(), { origin: 'https://evil.example' });
  const status = await new Promise((r) => { bad.on('unexpected-response', (_, res) => r(res.statusCode)); bad.on('error', () => {}); });
  assert.equal(status, 403);
  const good = new WebSocket(url(), { origin: 'https://yaml.armeniabot.com' });
  await new Promise((r) => good.once('open', r));
  good.close();
});

test('works on servers that were already running, http and https, and leaves their own pages alone', async (t) => {
  if (!early.https) t.diagnostic('no openssl here, so https was not checked');
  for (const [kind, s] of Object.entries(early)) {
    const at = s.address().port, lib = kind === 'https' ? https : http;
    const get = (path) => new Promise((ok, no) => { lib.get({ host: '127.0.0.1', port: at, path, rejectUnauthorized: false }, (res) => { let b = ''; res.on('data', (c) => { b += c; }).on('end', () => ok(b)); }).on('error', no); });
    assert.equal(JSON.parse(await get('/yaml-rooms/status')).ok, true, kind);
    assert.equal(await get('/home'), 'bot /home', kind);
    const ws = new WebSocket(`${kind === 'https' ? 'wss' : 'ws'}://127.0.0.1:${at}/yaml-rooms`, { rejectUnauthorized: false });
    await new Promise((ok, no) => { ws.on('open', ok).on('error', no); });
    ws.close();
  }
});
