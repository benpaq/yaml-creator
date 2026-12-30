// Everything the page knows, and the only place that changes it.
import { newDoc, validOp, apply, inverse, playerList, newId, allDone } from './doc.js';
import { Room } from './room.js';
import { catalog, defsFor, findGame, firstSource, sourceLabel, waitForDefs, versionsOf, onDefs, addCustom } from './catalog.js';
import { openYaml, readOptions, isWeighted, same, findOption } from './yamlio.js';

const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(`yaml-creator:${key}`)) ?? fallback; } catch { return fallback; } };
const keep = (key, value) => { try { localStorage.setItem(`yaml-creator:${key}`, JSON.stringify(value)); return true; } catch { return false; } };

const saved = load('current', null);
export const state = {
  id: saved?.id ?? newId(), doc: saved?.doc ?? newDoc(), view: 'games', sel: null, group: null, q: '', onlyChanged: false,
  me: load('me', ''), page: null, room: { state: 'off', code: null, people: [], you: null }, feed: [], marks: {}, notice: null, busy: null,
  undo: [], redo: [], follow: null, oneFile: load('oneFile', false), withFiles: load('withFiles', true),
  games: { q: '', s: [], p: [], by: 0, adult: load('adult', false), lim: {}, ver: {}, open: null }, version: 0,
};
if (playerList(state.doc).length) { state.view = 'options'; state.sel = playerList(state.doc)[0].id; }

const subs = new Set();
let queued = false;
export function redraw() { if (queued) return; queued = true; queueMicrotask(() => { queued = false; state.version++; subs.forEach((f) => f()); }); }
export const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
export function set(patch) { Object.assign(state, patch); redraw(); }
export function setGames(patch) { state.games = { ...state.games, ...patch }; if ('adult' in patch) keep('adult', patch.adult); redraw(); }
export function setPref(key, value) { keep(key, value); set({ [key]: value }); }
onDefs(redraw);

let noticeTimer;
export function notice(text, kind = 'info', action) {
  clearTimeout(noticeTimer);
  set({ notice: { text, kind, action } });
  noticeTimer = setTimeout(() => set({ notice: null }), action ? 12000 : 5000 + text.length * 45);
}

// ---- saving -------------------------------------------------------------------------------------
let saveTimer;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const entry = { id: state.id, doc: state.doc, room: state.room.code, at: Date.now() };
    if (!keep('current', entry)) return notice('This multiworld is too big to keep in the browser. Export it so you don’t lose it.', 'bad');
    if (playerList(state.doc).length) {
      const recent = load('recent', []).filter((r) => r.id !== state.id);
      while (!keep('recent', [entry, ...recent].slice(0, 15)) && recent.length) recent.pop();
    }
  }, 300);
}
/** Saves right now instead of a moment from now. Used when the page or the app is about to close. */
export const saveNow = () => keep('current', { id: state.id, doc: state.doc, room: state.room.code, at: Date.now() });
addEventListener('pagehide', saveNow);
export const recentList = () => load('recent', []).filter((r) => r.id !== state.id);

function replaceDoc(id, doc) {
  const first = playerList(doc)[0];
  Object.assign(state, { id, doc, undo: [], redo: [], feed: [], marks: {}, sel: first?.id ?? null, group: null, q: '', onlyChanged: false, view: first ? 'options' : 'games' });
  persist();
  redraw();
}
export function newMultiworld() { leaveRoom(); replaceDoc(newId(), newDoc()); }
export function openRecent(entry) { leaveRoom(); replaceDoc(entry.id, entry.doc); if (entry.room) joinRoom(entry.room); }
export function forgetRecent(id) { keep('recent', load('recent', []).filter((r) => r.id !== id)); redraw(); }

// ---- changes ------------------------------------------------------------------------------------
export function valueLabel(o, v) {
  if (v === undefined) return 'default';
  if (isWeighted(v)) return 'weighted chances';
  if (Array.isArray(v)) return v.length === 0 ? 'nothing' : v.length > 3 ? `${v.length} things` : v.join(', ');
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (v !== null && typeof v === 'object') return `${Object.keys(v).length} things`;
  if (v === 'random') return 'Random';
  return o?.choices?.find((c) => c[0] === v)?.[1] ?? String(v).slice(0, 60);
}

function describe(op, doc) {
  const p = op.p && doc.players[op.p];
  const game = p?.game ?? op.d?.game;
  switch (op.t) {
    case 'name': return { what: `renamed the multiworld to ${op.v || '…'}`, key: 'name' };
    case 'own': return { what: op.v ? 'made it so people can only change their own games' : 'let everybody change every game', key: 'own' };
    case 'add': return { what: `added ${op.d.game}`, game, key: `add${op.p}` };
    case 'del': return { what: `removed ${p?.game}`, key: `del${op.p}` };
    case 'set': return op.k === 'done' ? { what: op.v ? `marked ${game} as done` : `is still working on ${game}`, key: `d${op.p}` } : op.k === 'name' ? { what: `named the player ${op.v || '…'}`, game, key: `n${op.p}` } : op.k === 'src' ? { what: `switched to ${sourceLabel(op.v)}`, game, key: `s${op.p}` } : null;
    case 'opts': return { what: Object.keys(op.v).length ? 'changed many options at once' : 'put every option back to default', game, key: `o${op.p}` };
    case 'opt': {
      const o = findOption(p && defsFor(p, doc).defs, op.o), name = o?.name ?? op.o;
      return { what: op.v === undefined ? `put ${name} back to default` : isWeighted(op.v) ? `gave ${name} weighted chances` : `set ${name} to ${valueLabel(o, op.v)}`, game, key: `${op.p}/${op.o}`, p: op.p, o: op.o };
    }
    default: return null;
  }
}

function log(ops, who, before) {
  for (const op of ops) {
    const d = describe(op, op.t === 'del' ? before : state.doc);
    if (!d) continue;
    const entry = { ...d, who: who.n, c: who.c, me: !!who.me, at: Date.now() };
    const top = state.feed[0];
    state.feed = (top && top.key === d.key && top.who === who.n ? [entry, ...state.feed.slice(1)] : [entry, ...state.feed]).slice(0, 80);
    if (op.t === 'opt') {
      if (who.me) delete state.marks[`${op.p}/${op.o}`];
      else state.marks = { ...state.marks, [`${op.p}/${op.o}`]: { n: who.n, c: who.c, at: Date.now() } };
    }
  }
}

const meCard = () => ({ n: 'You', c: state.room.you?.c ?? '#ff8466', me: true });
export const mayEdit = (p) => !state.doc.own || state.room.state === 'off' || state.room.you?.host || p?.by === state.room.you?.id;

export function change(ops, { undo = true, quiet = false } = {}) {
  const back = [], done = [], before = state.doc;
  let doc = state.doc;
  for (const raw of ops) {
    // In a room the server notes who added each game. Note the same thing here, so both agree.
    const you = state.room.you, op = raw.t === 'add' && you && !(you.host && raw.d.by) ? { ...raw, d: { ...raw.d, by: you.id, byName: you.n } } : raw;
    if (!validOp(doc, op)) continue;
    if (op.p && op.t !== 'add' && !mayEdit(doc.players[op.p])) { notice(`Only ${doc.players[op.p].byName || 'the person who added it'} can change that game.`); continue; }
    const inv = inverse(doc, op);
    if (inv) back.unshift(inv);
    doc = apply(doc, op);
    done.push(op);
  }
  if (!done.length) return false;
  state.doc = doc;
  if (undo) {
    // Dragging a slider is one thing to undo, not fifty.
    const top = state.undo.at(-1), key = done.length === 1 && ['opt', 'set', 'name'].includes(done[0].t) ? `${done[0].t}${done[0].p}${done[0].o ?? done[0].k}` : null;
    if (key && top?.key === key && Date.now() - top.at < 1200) top.at = Date.now();
    else { state.undo.push({ ops: back, key, at: Date.now() }); if (state.undo.length > 200) state.undo.shift(); }
    state.redo = [];
  }
  if (!quiet) log(done, meCard(), before);
  if (room.state !== 'off') room.send(done);
  fixSelection();
  tellWhenDone(before);
  persist();
  redraw();
  return true;
}
/** In a room, says so the moment the last game is marked done. */
function tellWhenDone(before) {
  if (state.room.state === 'on' && allDone(state.doc) && !allDone(before)) notice("Everyone's done! Anyone can download the YAMLs now.", 'info', { label: 'Go to Export', run: () => set({ view: 'export' }) });
}
function stepBack(from, to) {
  const step = state[from].pop();
  if (!step) return;
  const back = [];
  let doc = state.doc;
  for (const op of step.ops) if (validOp(doc, op)) { const inv = inverse(doc, op); if (inv) back.unshift(inv); doc = apply(doc, op); }
  if (change(step.ops, { undo: false })) state[to].push({ ops: back, at: 0 });
  redraw();
}
export const undo = () => stepBack('undo', 'redo');
export const redo = () => stepBack('redo', 'undo');

function fixSelection() {
  if (state.sel && state.doc.players[state.sel]) return;
  const first = playerList(state.doc)[0];
  Object.assign(state, { sel: first?.id ?? null, group: null });
}

export function setOption(p, o, value) { change([{ t: 'opt', p, o: o.id, ...(same(value, o.default) ? {} : { v: value }) }]); }

export function select(id, group = null) { set({ view: 'options', sel: id, group, q: '', onlyChanged: false }); }

export function nextName() {
  const names = new Set(playerList(state.doc).map((p) => p.name.toLowerCase()));
  for (let i = names.size + 1; ; i++) if (!names.has(`player${i}`)) return `Player${i}`;
}
export function addPlayer(d, go = false) {
  const p = newId();
  change([{ t: 'add', p, d: { name: nextName(), opts: {}, ...d } }]);
  if (go) select(p);
  return p;
}
export function addGame(entry, version) {
  if (!entry.core && !entry.id) {  // nothing to download automatically: its page has the links
    const p = addPlayer({ game: entry.n, src: { type: 'page', n: entry.n } });
    notice(`Added ${entry.n}. It needs its .apworld, which has to be downloaded by hand.`, 'warn', { label: 'Show me how', run: () => select(p) });
    return p;
  }
  const src = firstSource(entry, version);
  const game = src.type === 'core' ? entry.core.game : entry.game ?? entry.n;
  const p = addPlayer({ game, src });
  // The name inside the .apworld is the one the YAML needs, and it can differ from the sheet's.
  if (src.type === 'index') versionsOf(src.id).then((list) => { const real = list.find((r) => r.v === src.v)?.game; if (real && real !== game) renameGame(p, real); }, () => {});
  notice(`Added ${entry.n}.`, 'info', { label: 'Edit options', run: () => select(p) });
  return p;
}
function renameGame(p, game) {
  const old = state.doc.players[p];
  if (!old || old.game === game) return;
  change([{ t: 'del', p }, { t: 'add', p, d: { ...old, game } }], { undo: false, quiet: true });
}
export async function pickVersion(p, value) {
  const player = state.doc.players[p], entry = findGame(player.game);
  change([{ t: 'set', p, k: 'src', v: value === 'core' ? { type: 'core' } : { type: 'index', id: entry.id, v: value } }]);
  // Options that this version doesn't have stay in the file, and the page points them out.
  waitForDefs(state.doc.players[p], state.doc);
}

// ---- opening files ------------------------------------------------------------------------------
export async function takeFiles(files) {
  for (const file of files) {
    if (/\.apworld$/i.test(file.name)) await takeApworld(file);
    else if (/\.(ya?ml|txt)$/i.test(file.name)) await takeYaml(file);
    else notice(`${file.name} isn't a .yaml or .apworld file.`, 'bad');
  }
}

const customs = load('customs', []);
export const customList = () => customs;
async function takeApworld(file, forPlayer) {
  set({ busy: `Reading ${file.name}…` });
  try {
    const world = await addCustom(file, (text) => set({ busy: text }));
    const row = { h: world.h, game: world.game, version: world.version, file: world.file };
    const at = customs.findIndex((c) => c.game === row.game);
    if (at >= 0) customs.splice(at, 1);
    customs.unshift(row);
    keep('customs', customs);
    if (forPlayer) useCustom(row, forPlayer, world); else notice(`${world.game} is ready. It's at the top of the game list.`, 'info', { label: 'Add to multiworld', run: () => useCustom(row) });
  } catch (error) { notice(`${file.name} couldn't be read. ${error.message}`, 'bad'); }
  set({ busy: null });
}
export const replaceApworld = (file, p) => takeApworld(file, p);
export async function useCustom(row, forPlayer) {
  const { getFile } = await import('./files.js');
  const kept = await getFile(`defs:${row.h}`);
  if (!kept) return notice('That file is gone from this browser. Add it again.', 'bad');
  // The options travel with the multiworld, so friends in the room can edit this game too.
  const full = { defs: kept.defs, names: kept.names }, v = JSON.stringify(full).length < 850000 ? full : { defs: kept.defs };
  const src = { type: 'custom', h: row.h, file: row.file, version: row.version ?? '' };
  const def = { t: 'def', h: row.h, v };
  if (forPlayer && state.doc.players[forPlayer]) {
    const page = state.doc.players[forPlayer].src?.type;
    if (!page || page === 'page') renameGame(forPlayer, row.game);  // now we know what the game calls itself
    if (state.doc.players[forPlayer].game !== row.game) return notice(`That .apworld is for ${row.game}, not ${state.doc.players[forPlayer].game}.`, 'bad');
    change([def, { t: 'set', p: forPlayer, k: 'src', v: src }]);
  } else { change([def], { undo: false, quiet: true }); select(addPlayer({ game: row.game, src })); }
}

async function takeYaml(file) {
  const { players, problems } = openYaml(await file.text());
  const notes = [...problems];
  let last = null;
  for (const found of players) {
    const entry = findGame(found.game), custom = customs.find((c) => c.game === found.game);
    let src = {};
    if (entry?.core && entry.core.game === found.game) src = { type: 'core' };
    else if (entry?.id) {
      src = firstSource(entry);
      if (found.wants) {
        const list = await versionsOf(entry.id).catch(() => []);
        const match = list.find((r) => (r.wv ?? r.v).replace(/^v/, '') === found.wants) ?? list.find((r) => r.v.replace(/^v/, '').startsWith(found.wants));
        if (match) src = { ...src, v: match.v };
      }
    } else if (custom) src = { type: 'custom', h: custom.h, file: custom.file, version: custom.version ?? '' };
    if (src.type === 'custom') { const { getFile } = await import('./files.js'); const kept = await getFile(`defs:${src.h}`); if (kept) change([{ t: 'def', h: src.h, v: { defs: kept.defs, names: kept.names } }], { undo: false, quiet: true }); }
    const draft = { game: found.game, src, opts: {} };
    set({ busy: `Opening ${file.name}…` });
    const defs = src.type ? await waitForDefs(draft, state.doc) : { state: 'error' };
    const read = readOptions(found.section, defs.defs);
    const extra = { ...found.extra, ...(Object.keys(read.game).length ? { game: read.game } : {}) };
    last = addPlayer({ ...draft, name: found.name.slice(0, 64), opts: read.opts, ...(found.desc ? { desc: found.desc.slice(0, 1900) } : {}), ...(Object.keys(extra).length ? { extra } : {}) });
    if (!src.type) notes.push(`${found.game} isn't on the sheet. Add its .apworld to edit it with names and descriptions.`);
    if (read.bad.length) notes.push(`${found.game}: some values aren't accepted in this version, so they're back to default: ${read.bad.slice(0, 4).join(', ')}${read.bad.length > 4 ? ` and ${read.bad.length - 4} more` : ''}.`);
    if (read.unknown.length) notes.push(`${found.game}: ${read.unknown.length} option${read.unknown.length > 1 ? 's' : ''} in the file ${read.unknown.length > 1 ? "aren't" : "isn't"} in this version.`);
  }
  if (notes.length) notice(`${file.name}: ${notes.join(' ')}`, last ? 'warn' : 'bad'); else notice(`Opened ${file.name}.`);
  if (last) select(last);
  set({ busy: null });
}

// ---- rooms --------------------------------------------------------------------------------------
export const room = new Room({
  onDoc: (doc) => {
    const before = state.doc;
    state.doc = doc;
    if (!arriving) tellWhenDone(before);
    if (arriving && playerList(doc).length) state.view = 'options';
    arriving = false;
    fixSelection(); persist(); redraw();
  },
  onOps: (ops, who) => { log(ops, who ?? { n: 'Somebody', c: '#a9c7c5' }, state.doc); redraw(); },
  onPeople: () => {
    state.room = { ...state.room, people: [...room.people.values()], you: room.you ?? null };
    if (state.follow) goTo(room.people.get(state.follow), true);
    redraw();
  },
  onState: (s) => {
    state.room = { ...state.room, state: s, code: room.code, you: s === 'off' ? null : room.you ?? null };
    if (s === 'on') {
      history.replaceState(null, '', `#${room.code}`);
      const id = `room-${room.code}`;
      if (state.id !== id) { if (sharing) forgetRecent(state.id); state.id = id; }
      sharing = false;
      persist();
    }
    if (s === 'off') { state.follow = null; if (location.hash) history.replaceState(null, '', location.pathname + location.search); }
    redraw();
  },
  onNotice: (text, code) => notice(text, code ? 'bad' : 'warn'),
});
export function setMe(name) { state.me = name; keep('me', name); room.rename(name || 'Guest'); redraw(); }
let sharing = false, arriving = false;
export function startRoom() { sharing = true; room.create(state.me || 'Guest', state.doc); }
export function joinRoom(code) {
  const found = String(code).toLowerCase().match(/[a-z]+-[a-z]+-[a-z0-9]{5}/);
  if (!found) return notice("That doesn't look like a room link. It ends in something like coral-otter-7k3qx.", 'bad');
  if (playerList(state.doc).length && state.room.code !== found[0]) persist();
  Object.assign(state, { undo: [], redo: [], feed: [], marks: {} });
  arriving = true;
  room.join(state.me || 'Guest', found[0]);
  return undefined;
}
export function leaveRoom() { if (room.state !== 'off') room.leave(); }

export function goTo(person, following = false) {
  const at = person?.at;
  if (!at?.v) return;
  const same0 = state.view === at.v && (at.v !== 'options' || (state.sel === at.p && (state.group === at.g || !at.g)));
  if (!same0) Object.assign(state, { view: at.v, ...(at.v === 'options' && state.doc.players[at.p] ? { sel: at.p, group: at.g ?? null, q: '', onlyChanged: false } : {}) });
  redraw();
  if (at.a) setTimeout(() => document.querySelector(`[data-a="${CSS.escape(at.a)}"]`)?.scrollIntoView({ block: 'center', behavior: following ? 'smooth' : 'auto' }), 60);
}

// Pick up where they left off, or go straight into the room in the address.
export function begin() {
  const code = location.hash.slice(1);
  if (/^[a-z]+-[a-z]+-[a-z0-9]{5}$/.test(code)) { if (state.me || saved?.room === code) joinRoom(code); else set({ asked: code }); } else if (saved?.room) joinRoom(saved.room);
}
export { catalog };
