// The connection to a live room. The server's order wins: `base` is what the server has confirmed, and
// what's on screen is `base` plus the changes of ours that it hasn't confirmed yet.
import { apply, validOp } from './doc.js';
import { roomsSocket } from './config.js';

const secretKey = 'yaml-creator:secret';
function secret() {
  let s = localStorage.getItem(secretKey);
  if (!s) { s = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem(secretKey, s); }
  return s;
}

export class Room {
  constructor({ onDoc, onPeople, onOps, onState, onNotice }) {
    Object.assign(this, { onDoc, onPeople, onOps, onState, onNotice });
    this.people = new Map();
    this.pending = [];
    this.out = [];
    this.n = 1;
    this.tries = 0;
    this.state = 'off';
  }

  create(name, doc) { this.hello = { t: 'create', n: name, secret: secret(), doc }; this.code = null; this.open(); }
  join(name, code) { this.hello = { t: 'join', n: name, secret: secret(), code }; this.code = code; this.open(); }

  open() {
    this.set('connecting');
    const ws = this.ws = new WebSocket(roomsSocket);
    const slow = setTimeout(() => ws.close(), 15000);
    ws.onopen = () => ws.send(JSON.stringify(this.hello));
    ws.onmessage = ({ data }) => { if (ws === this.ws) { clearTimeout(slow); this.take(JSON.parse(data)); } };
    ws.onclose = () => {
      clearTimeout(slow);
      if (ws !== this.ws || this.state === 'off') return;
      if (!this.code) { this.leave(); this.onNotice("Couldn't reach the rooms server, so nothing was shared. Your work is still here."); return; }
      this.people.clear();
      this.onPeople();
      this.set('lost');
      this.timer = setTimeout(() => this.open(), Math.min(20000, 800 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6));
    };
    ws.onerror = () => {};
  }

  set(state) { this.state = state; this.onState(state); }

  take(m) {
    switch (m.t) {
      case 'room':
        this.tries = 0;
        this.code = m.code;
        this.you = m.you;
        this.hello = { t: 'join', n: m.you.n, secret: secret(), code: m.code };
        this.people = new Map(m.people.map((p) => [p.id, p]));
        this.base = m.doc;
        this.set('on');
        // Changes made while the connection was down go out again now.
        this.out = this.pending.flatMap((p) => p.ops).concat(this.out);
        this.pending = [];
        this.show();
        this.flush();
        this.onPeople();
        break;
      case 'ops':
        for (const op of m.ops) if (validOp(this.base, op)) this.base = apply(this.base, op);
        this.show();
        this.onOps(m.ops, this.people.get(m.by));
        break;
      case 'ack': {
        const i = this.pending.findIndex((p) => p.n === m.n);
        if (i < 0) break;
        const [done] = this.pending.splice(i, 1);
        if (m.doc) {
          this.base = m.doc;
          this.show();
          this.onNotice(m.refused === 'own' ? "Only the person who added that game can change it." : "That change couldn't be shared, so it was undone.");
        } else for (const op of done.ops) if (validOp(this.base, op)) this.base = apply(this.base, op);
        break;
      }
      case 'join': this.people.set(m.who.id, m.who); this.onPeople(m.who); break;
      case 'leave': this.people.delete(m.id); this.onPeople(); break;
      case 'at': { const p = this.people.get(m.id); if (p) { p.at = m.at; this.onPeople(); } break; }
      case 'error':
        this.leave();
        this.onNotice(m.text, m.code);
        break;
      default:
    }
  }

  show() {
    let doc = this.base;
    for (const op of [...this.pending.flatMap((p) => p.ops), ...this.out]) if (validOp(doc, op)) doc = apply(doc, op);
    this.onDoc(doc);
  }

  /** Our own changes. Dragging a slider makes dozens, so only the last value in each moment is sent. */
  send(ops) {
    for (const op of ops) {
      const last = this.out.at(-1);
      if (last && last.t === op.t && last.p === op.p && last.o === op.o && last.k === op.k && ['opt', 'set', 'name', 'opts'].includes(op.t)) this.out[this.out.length - 1] = op;
      else this.out.push(op);
    }
    this.later ??= setTimeout(() => this.flush(), 70);
  }

  flush() {
    clearTimeout(this.later);
    this.later = undefined;
    if (this.state !== 'on' || !this.out.length || this.ws.readyState !== 1) return;
    const ops = this.out.splice(0, 200), n = this.n++;
    this.pending.push({ n, ops });
    this.ws.send(JSON.stringify({ t: 'ops', n, ops }));
    if (this.out.length) this.later = setTimeout(() => this.flush(), 30);
  }

  at(where) {
    const text = JSON.stringify(where);
    if (this.state !== 'on' || text === this.lastAt) return;
    this.lastAt = text;
    this.wantAt = where;
    this.atTimer ??= setTimeout(() => { this.atTimer = undefined; if (this.state === 'on' && this.ws.readyState === 1) this.ws.send(JSON.stringify({ t: 'at', ...this.wantAt })); }, 60);
  }

  rename(n) { if (this.you) this.you.n = n; if (this.hello) this.hello.n = n; if (this.state === 'on') this.ws.send(JSON.stringify({ t: 'rename', n })); }

  leave() {
    clearTimeout(this.timer);
    this.flush();
    const ws = this.ws;
    this.ws = null;
    this.code = null;
    this.pending = [];
    this.out = [];
    this.people.clear();
    this.set('off');
    ws?.close();
    this.onPeople();
  }
}
