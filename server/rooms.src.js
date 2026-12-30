// Live rooms for the YAML creator.
//
// Keeps each room's multiworld in memory (and on disk, so a restart loses nothing), checks every change
// with the same code the page uses (site/js/doc.js), and passes it on to everybody else in the room.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { newDoc, validOp, allowed, apply, LIMITS } from '../site/js/doc.js';

const COLORS = ['#ff9ccb', '#bfe57a', '#7cc8ff', '#ffc46b', '#c9a7ff', '#6fe3c4', '#ff9d86', '#f2e27c', '#9db4ff', '#e3a0e8'];
const WORDS_A = 'amber azure brave breezy calm coral cosmic crisp dusty eager fizzy fuzzy gentle golden happy hidden jolly lucky mellow misty neon noble odd pearl quiet rapid royal rusty sandy shiny silver sleepy snowy solar spicy stormy sunny swift tidal velvet wild windy witty zesty'.split(' ');
const WORDS_B = 'anchor badger beacon canoe castle comet crab dolphin ember falcon fern ferry fox gecko harbor heron island kelp lagoon lantern lemur lotus maple marlin meadow otter owl palm panda pebble pelican pirate puffin raven reef sail seal shark shell squid summit tiger turtle volcano walrus whale'.split(' ');
const DAY = 86400000;

export function createRooms({ dir, log = console, keepDays = 60, maxRooms = 2000, maxPeople = 40, maxFromOneAddress = 40, origins = null } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const rooms = new Map();           // code -> { doc, seq, people, hosts, touched, dirty }
  const perAddress = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_500_000, perMessageDeflate: { threshold: 2048 } });
  const file = (code) => path.join(dir, `${code}.json`);
  const goodCode = (code) => typeof code === 'string' && /^[a-z]+-[a-z]+-[a-z0-9]{5}$/.test(code);
  const hash = (secret) => crypto.createHash('sha256').update(String(secret)).digest('hex');
  const chance = (list) => list[crypto.randomInt(list.length)];

  function freshCode() {
    for (;;) {
      const tail = Array.from({ length: 5 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[crypto.randomInt(31)]).join('');
      const code = `${chance(WORDS_A)}-${chance(WORDS_B)}-${tail}`;
      if (!rooms.has(code) && !fs.existsSync(file(code))) return code;
    }
  }

  function load(code) {
    if (!goodCode(code)) return null;
    let room = rooms.get(code);
    if (room) return room;
    try {
      const saved = JSON.parse(fs.readFileSync(file(code), 'utf8'));
      room = { code, doc: saved.doc, seq: saved.seq || 0, host: saved.host, people: new Map(), touched: Date.now(), dirty: false };
      rooms.set(code, room);
      return room;
    } catch { return null; }
  }

  function save(room) {
    if (!room.dirty) return;
    room.dirty = false;
    const target = file(room.code), draft = `${target}.tmp`;
    try {
      fs.writeFileSync(draft, JSON.stringify({ doc: room.doc, seq: room.seq, host: room.host }));
      fs.renameSync(draft, target);
    } catch (error) { room.dirty = true; log.error('[yaml-rooms] could not save', room.code, error.message); }
  }

  function tidy() {
    const now = Date.now();
    for (const room of rooms.values()) {
      save(room);
      if (!room.people.size && now - room.touched > 600000 && !room.dirty) rooms.delete(room.code);
    }
  }
  function sweep() {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      try { if (!rooms.has(name.replace(/\.json$/, '')) && Date.now() - fs.statSync(full).mtimeMs > keepDays * DAY) fs.unlinkSync(full); } catch { /* gone already */ }
    }
  }
  const timers = [setInterval(tidy, 5000), setInterval(sweep, DAY / 4), setInterval(() => {
    for (const ws of wss.clients) { if (ws.alive === false) ws.terminate(); else { ws.alive = false; ws.ping(); } }
  }, 30000)];
  timers.forEach((t) => t.unref());

  const send = (ws, message) => { if (ws.readyState === 1) ws.send(JSON.stringify(message)); };
  const others = (room, me, message) => {
    const text = JSON.stringify(message);
    for (const person of room.people.values()) {
      if (person !== me && person.ws.readyState === 1 && person.ws.bufferedAmount < 4_000_000) person.ws.send(text);
    }
  };
  const card = (p) => ({ id: p.id, n: p.n, c: p.c, host: p.host, at: p.at });

  function join(ws, message, address) {
    const name = String(message.n || 'Guest').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24) || 'Guest';
    const secret = typeof message.secret === 'string' && message.secret.length >= 16 && message.secret.length <= 100 ? message.secret : null;
    if (!secret) return send(ws, { t: 'error', code: 'bad', text: 'This page is out of date. Reload it and try again.' });
    let room;
    if (message.t === 'create') {
      if (fs.readdirSync(dir).length >= maxRooms) return send(ws, { t: 'error', code: 'full', text: 'The server is full right now.' });
      let doc = newDoc();
      // Replay what the host already had, through the same checks as any other change.
      const start = message.doc || {}, ops = [{ t: 'name', v: start.name }];
      for (const [h, v] of Object.entries(start.defs || {})) ops.push({ t: 'def', h, v });
      const mine = hash(secret).slice(0, 12);
      for (const [p, d] of Object.entries(start.players || {})) ops.push({ t: 'add', p, d: { ...d, by: mine, byName: name } });
      for (const op of ops) if (validOp(doc, op)) doc = apply(doc, op);
      room = { code: freshCode(), doc, seq: 0, host: hash(secret), people: new Map(), touched: Date.now(), dirty: true };
      rooms.set(room.code, room);
      save(room);
    } else {
      room = load(String(message.code || '').toLowerCase());
      if (!room) return send(ws, { t: 'error', code: 'missing', text: "That room doesn't exist, or it was closed after 60 days without use." });
    }
    if (room.people.size >= maxPeople) return send(ws, { t: 'error', code: 'full', text: `This room already has ${maxPeople} people in it.` });
    const id = hash(secret).slice(0, 12);  // the same person gets the same id back after a reconnect
    const old = room.people.get(id);
    if (old) { old.replaced = true; send(old.ws, { t: 'error', code: 'elsewhere', text: 'You opened this room in another window.' }); old.ws.close(); }
    const used = new Set([...room.people.values()].map((p) => p.c));
    const me = { id, n: name, c: old?.c || COLORS.find((c) => !used.has(c)) || chance(COLORS), host: room.host === hash(secret), ws, at: null, room, address };
    room.people.set(id, me);
    room.touched = Date.now();
    send(ws, { t: 'room', code: room.code, seq: room.seq, doc: room.doc, you: card(me), people: [...room.people.values()].filter((p) => p !== me).map(card) });
    others(room, me, { t: 'join', who: card(me) });
    return me;
  }

  function change(me, message) {
    const { room } = me, ops = Array.isArray(message.ops) ? message.ops.slice(0, 200) : [];
    const good = [];
    let refused = null;
    for (const raw of ops) {
      // Who added a game is decided here, not by the page. Only the host can put somebody else's game back.
      const op = raw?.t === 'add' && raw.d && typeof raw.d === 'object' ? { ...raw, d: { ...raw.d, ...(me.host && /^[0-9a-f]{12}$/.test(raw.d.by) ? {} : { by: me.id, byName: me.n }) } } : raw;
      if (!validOp(room.doc, op)) { refused = 'bad'; continue; }
      if (!allowed(room.doc, op, me)) { refused = 'own'; continue; }
      const next = apply(room.doc, op);
      if (op.t === 'add' || op.t === 'def' || op.t === 'opts') {
        if (JSON.stringify(next).length > 12_000_000) { refused = 'big'; continue; }
      }
      room.doc = next;
      good.push(op);
    }
    if (good.length) {
      room.seq += 1;
      room.dirty = true;
      room.touched = Date.now();
      others(room, me, { t: 'ops', seq: room.seq, by: me.id, ops: good });
    }
    // The sender already shows the change. If any part was refused, send back the real state.
    send(me.ws, { t: 'ack', n: message.n, seq: room.seq, ...(refused ? { refused, doc: room.doc } : {}) });
  }

  wss.on('connection', (ws, request, address) => {
    let me = null, tokens = 120, last = Date.now();
    ws.alive = true;
    perAddress.set(address, (perAddress.get(address) || 0) + 1);
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    const hello = setTimeout(() => { if (!me) ws.close(); }, 15000);
    ws.on('message', (data, binary) => {
      const now = Date.now();
      tokens = Math.min(120, tokens + (now - last) * 0.05);  // 50 messages a second, with room for bursts
      last = now;
      if (binary || (tokens -= 1) < 0) return ws.close(1008, 'Too many messages');
      let message;
      try { message = JSON.parse(data.toString()); } catch { return ws.close(1003, 'Not JSON'); }
      if (!message || typeof message !== 'object') return;
      try {
        if (!me) {
          if (message.t === 'join' || message.t === 'create') me = join(ws, message, address) || null;
        } else if (message.t === 'ops') change(me, message);
        else if (message.t === 'at') {
          const { v, p, g, a, x, y, vx, vy } = message, speed = (n) => (Number.isFinite(n) ? Math.max(-60, Math.min(60, n)) : 0), text = (s) => (typeof s === 'string' ? s.slice(0, 120) : undefined), part = (n) => (Number.isFinite(n) ? Math.max(-1, Math.min(2, n)) : undefined);
          me.at = { v: text(v), p: text(p), g: text(g), a: text(a), x: part(x), y: part(y), vx: speed(vx), vy: speed(vy) };
          others(me.room, me, { t: 'at', id: me.id, at: me.at });
        } else if (message.t === 'rename') {
          me.n = String(message.n || '').trim().slice(0, 24) || me.n;
          others(me.room, me, { t: 'join', who: card(me) });
        } else if (message.t === 'ping') send(ws, { t: 'pong' });
      } catch (error) { log.error('[yaml-rooms]', error); ws.close(1011, 'Something went wrong'); }
    });
    ws.on('close', () => {
      clearTimeout(hello);
      const left = (perAddress.get(address) || 1) - 1;
      if (left > 0) perAddress.set(address, left); else perAddress.delete(address);
      if (!me || me.replaced) return;
      me.room.people.delete(me.id);
      me.room.touched = Date.now();
      others(me.room, me, { t: 'leave', id: me.id });
    });
  });

  const originOk = (request) => !origins || !request.headers.origin || origins.some((o) => (o instanceof RegExp ? o.test(request.headers.origin) : o === request.headers.origin));
  const addressOf = (request) => String(request.headers['cf-connecting-ip'] || request.socket.remoteAddress || '?');

  return {
    /** For a server's "upgrade" event. */
    upgrade(request, socket, head) {
      const address = addressOf(request);
      if (!originOk(request) || (perAddress.get(address) || 0) >= maxFromOneAddress) { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return socket.destroy(); }
      wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request, address));
    },
    stats: () => ({ rooms: rooms.size, people: [...rooms.values()].reduce((n, r) => n + r.people.size, 0) }),
    close() { timers.forEach(clearInterval); for (const room of rooms.values()) save(room); for (const ws of wss.clients) ws.terminate(); wss.close(); },
    LIMITS,
  };
}
