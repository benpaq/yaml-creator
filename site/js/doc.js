// The multiworld being edited, as plain data, and the only ways to change it.
// The page, the Windows app and the rooms server all run this same file, so everybody ends up with
// the same result. Every change is a small "op":
//   { t: 'name', v }                 rename the multiworld
//   { t: 'add', p, d }               add a player     { t: 'del', p }  remove one
//   { t: 'set', p, k, v }            change a player's name, version source, whether it's done, ...
//                                    (changing anything else about a game takes its done mark off again)
//   { t: 'opt', p, o, v }            set one option; no v = back to the default
//   { t: 'opts', p, v }              replace all of a player's options (presets, opened files)
//   { t: 'move', p, v }              change a player's place in the list
//   { t: 'own', v }                  only let people change their own games
//   { t: 'def', h, v }               options of a custom .apworld, shared with the room

export const LIMITS = { players: 200, options: 3000, name: 80, value: 60000, defs: 24, def: 900000 };
const FIELDS = { name: 64, src: 2000, extra: 60000, desc: 2000, done: 5 };
const BAD_KEY = /^(__proto__|constructor|prototype)$/;

export const newDoc = (name = 'My multiworld') => ({ name, own: false, players: {}, defs: {} });

const isId = (x) => typeof x === 'string' && /^[\w-]{1,40}$/.test(x) && !BAD_KEY.test(x);
const isKey = (x) => typeof x === 'string' && x.length > 0 && x.length <= 200 && !BAD_KEY.test(x);
const size = (x) => (x === undefined ? 0 : JSON.stringify(x).length);
const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function goodOptions(v) {
  if (!plain(v)) return false;
  const keys = Object.keys(v);
  return keys.length <= LIMITS.options && keys.every((k) => isKey(k) && v[k] !== null && size(v[k]) <= LIMITS.value);
}

/** Is this op well formed? Ops come from other people, so nothing is assumed. */
export function validOp(doc, op) {
  if (!plain(op)) return false;
  const player = isId(op.p) && Object.hasOwn(doc.players, op.p);
  switch (op.t) {
    case 'name': return typeof op.v === 'string' && op.v.length <= LIMITS.name;
    case 'own': return typeof op.v === 'boolean';
    case 'add': return isId(op.p) && !Object.hasOwn(doc.players, op.p) && Object.keys(doc.players).length < LIMITS.players
      && plain(op.d) && typeof op.d.game === 'string' && op.d.game.length <= 200 && typeof op.d.name === 'string'
      && op.d.name.length <= FIELDS.name && goodOptions(op.d.opts ?? {}) && size(op.d) <= 400000;
    case 'del': return player;
    case 'move': return player && Number.isFinite(op.v);
    case 'set': return player && Object.hasOwn(FIELDS, op.k) && size(op.v) <= FIELDS[op.k] + 2
      && (op.k !== 'name' && op.k !== 'desc' || typeof op.v === 'string') && (op.k !== 'src' || plain(op.v)) && (op.k !== 'done' || typeof op.v === 'boolean');
    case 'opt': return player && isKey(op.o) && op.v !== null && size(op.v) <= LIMITS.value;
    case 'opts': return player && goodOptions(op.v);
    case 'def': return isId(op.h) && plain(op.v) && size(op.v) <= LIMITS.def
      && (Object.hasOwn(doc.defs, op.h) || Object.keys(doc.defs).length < LIMITS.defs);
    default: return false;
  }
}

/** With "own games only" on, may this person make this change? The person who made the room always may. */
export function allowed(doc, op, who) {
  if (!who || who.host) return true;
  if (op.t === 'own') return false;
  if (!doc.own) return true;
  if (op.t === 'add' || op.t === 'def') return true;
  return op.p !== undefined && doc.players[op.p]?.by === who.id;
}

/** Applies an op and returns the new document. Untouched parts keep their identity. */
export function apply(doc, op) {
  const change = (patch) => ({ ...doc, players: { ...doc.players, [op.p]: { ...doc.players[op.p], ...patch } } });
  switch (op.t) {
    case 'name': return { ...doc, name: op.v };
    case 'own': return { ...doc, own: op.v };
    case 'add': {
      const { game, name, by = '', byName = '', src = {}, opts = {}, extra, desc, order } = op.d;
      const last = Math.max(0, ...Object.values(doc.players).map((p) => p.order));
      const player = { game, name, by, byName, src, opts, order: Number.isFinite(order) ? order : last + 1 };
      if (extra) player.extra = extra;
      if (desc) player.desc = desc;
      return { ...doc, players: { ...doc.players, [op.p]: player } };
    }
    case 'del': {
      const players = { ...doc.players };
      delete players[op.p];
      return { ...doc, players };
    }
    case 'move': return change({ order: op.v });
    case 'set': return change(op.k === 'done' ? { done: op.v } : { [op.k]: op.v, done: false });
    case 'opt': {
      const opts = { ...doc.players[op.p].opts };
      if (op.v === undefined) delete opts[op.o]; else opts[op.o] = op.v;
      return change({ opts, done: false });
    }
    case 'opts': return change({ opts: op.v, done: false });
    case 'def': return { ...doc, defs: { ...doc.defs, [op.h]: op.v } };
    default: return doc;
  }
}

/** The op that undoes this one. Call it before applying. */
export function inverse(doc, op) {
  const p = op.p && doc.players[op.p];
  switch (op.t) {
    case 'name': return { t: 'name', v: doc.name };
    case 'own': return { t: 'own', v: doc.own };
    case 'add': return { t: 'del', p: op.p };
    case 'del': return { t: 'add', p: op.p, d: p };
    case 'move': return { t: 'move', p: op.p, v: p.order };
    case 'set': return { t: 'set', p: op.p, k: op.k, v: p[op.k] ?? (op.k === 'src' ? {} : op.k === 'done' ? false : '') };
    case 'opt': return { t: 'opt', p: op.p, o: op.o, v: p.opts[op.o] };
    case 'opts': return { t: 'opts', p: op.p, v: p.opts };
    default: return null;
  }
}

export const playerList = (doc) => Object.entries(doc.players).map(([id, p]) => ({ id, ...p }))
  .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
export const allDone = (doc) => { const all = Object.values(doc.players); return all.length > 0 && all.every((p) => p.done); };
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => (b % 36).toString(36)).join('');
