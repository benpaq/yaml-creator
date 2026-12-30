// Reads and writes Archipelago's YAML files.
//
// How a value is kept while editing:
//   toggle true/false, choice 'name', range 42, set/list ['A'], counter { A: 1 }, text 'x'
//   'random', 'random-low', 'random-range-1-9', ... stay as that text
//   weighted: { $w: [[value, weight], ...] }
import { Document, parseAllDocuments, YAMLMap, Scalar, Pair, visit } from 'yaml';

export const isWeighted = (v) => v !== null && typeof v === 'object' && Array.isArray(v.$w);
export const isRandom = (v) => typeof v === 'string' && /^random($|-(low|middle|high)$|-range-)/.test(v);
export const eachOption = (defs) => defs ? defs.groups.flatMap((g) => g.options) : [];
export const findOption = (defs, id) => eachOption(defs).find((o) => o.id === id);
export const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const NONE = Symbol('none');
const empty = (v) => v !== null && typeof v === 'object' && Object.keys(v).length === 0;
const isDefault = (v, o) => same(v, o.default) || (empty(v) && empty(o.default));

/** Archipelago reads files as YAML 1.1, where on/off/yes/no are booleans. This keeps such words quoted. */
const YAML11 = { version: '1.1', schema: 'yaml-1.1', merge: false };
const OUT = { lineWidth: 0, minContentWidth: 0, flowCollectionPadding: false };

function scalarText(v) { return typeof v === 'boolean' ? String(v) : v; }

/** One option value as it goes into the file. */
export function toFile(value, option) {
  if (isWeighted(value)) {
    const map = new YAMLMap();
    for (const [k, w] of value.$w) {
      const key = option?.kind === 'range' && typeof k === 'number' ? k : String(k);
      map.items.push(new Pair(new Scalar(key), new Scalar(w)));
    }
    return map;
  }
  return scalarText(value);
}

/** The whole file for one player. */
export function writeYaml(player, defs, { ap, version, all = true } = {}) {
  const extra = player.extra ?? {};
  const root = { name: player.name || 'Player', ...(player.desc ? { description: player.desc } : {}), game: player.game };
  const requires = { ...(extra.requires ?? {}) };
  if (ap) requires.version = ap;
  if (version) requires.game = { [player.game]: version }; else delete requires.game;
  if (Object.keys(requires).length) root.requires = requires;
  const doc = new Document({}, YAML11);
  for (const [k, v] of Object.entries(root)) doc.set(doc.createNode(k), doc.createNode(v));

  const section = new YAMLMap();
  const known = new Set();
  let shown = 0, hidden = 0;
  for (const group of defs?.groups ?? []) {
    let first = true;
    for (const o of group.options) {
      known.add(o.id);
      const has = Object.hasOwn(player.opts, o.id);
      if (!has && (!all || o.vis === 0)) { hidden++; continue; }
      const raw = toFile(has ? player.opts[o.id] : o.default, o);
      const value = raw instanceof YAMLMap ? raw : doc.createNode(raw, { flow: false });
      if (value.items?.length === 0) value.flow = true;
      const key = new Scalar(o.id);
      if (first) { key.commentBefore = ` ${group.name}`; key.spaceBefore = shown > 0; first = false; }
      section.items.push(new Pair(key, value));
      shown++;
    }
  }
  // Options this version doesn't know, and settings such as triggers, are kept as they were.
  for (const [k, v] of Object.entries(player.opts)) {
    if (!known.has(k)) section.items.push(new Pair(new Scalar(k), doc.createNode(toFile(v))));
  }
  for (const [k, v] of Object.entries(extra.game ?? {})) section.items.push(new Pair(new Scalar(k), doc.createNode(v)));
  if (!section.items.length) section.flow = true;
  if (!all && hidden) section.comment = ` ${hidden} more at their defaults`;
  doc.set(doc.createNode(player.game), section);
  for (const [k, v] of Object.entries(extra.top ?? {})) doc.set(doc.createNode(k), doc.createNode(v));
  visit(doc, { Scalar(_, node) { if (typeof node.value === 'string' && node.value.includes('\n')) node.type = 'BLOCK_LITERAL'; } });
  // Python's YAML reader only takes 9.0e-7 as a number, not 9e-7.
  return doc.toString(OUT).replace(/(:|-) (-?\d+)e([+-]\d+)$/gm, '$1 $2.0e$3');
}

const number = (x) => (typeof x === 'number' ? x : typeof x === 'string' && /^-?\d+$/.test(x.trim()) ? +x : NaN);

/** A single (not weighted) value from a file, in the form the editor uses. NONE when it makes no sense. */
function single(raw, o) {
  if (raw === null || raw === undefined) return NONE;
  if (!o) return raw;
  const text = typeof raw === 'string' ? raw.trim() : raw;
  if (typeof text === 'string' && isRandom(text.toLowerCase()) && !['text', 'set', 'list', 'dict', 'counter', 'plando'].includes(o.kind)) return text.toLowerCase();
  switch (o.kind) {
    case 'toggle': {
      if (typeof text === 'boolean') return text;
      if (typeof text === 'number') return text !== 0;
      if (/^(true|on|yes|1|enabled?)$/i.test(text)) return true;
      if (/^(false|off|no|0|none|null|disabled?)$/i.test(text)) return false;
      return NONE;
    }
    case 'choice': case 'text_choice': {
      const word = String(typeof text === 'boolean' ? (text ? 'true' : 'false') : text);
      const find = (w) => o.choices.find((c) => c[0].toLowerCase() === w.toLowerCase())?.[0]
        ?? Object.entries(o.aliases ?? {}).find(([a]) => a.toLowerCase() === w.toLowerCase())?.[1];
      const hit = find(word) ?? find(word.replace(/[\s-]+/g, '_')) ?? (typeof text === 'boolean' ? find(text ? 'on' : 'off') ?? find(text ? 'yes' : 'no') : undefined);
      return hit ?? (o.kind === 'text_choice' ? word : NONE);
    }
    case 'range': {
      const n = number(text);
      if (!Number.isNaN(n)) return n;
      const special = o.special?.find(([k]) => k.toLowerCase() === String(text).toLowerCase());
      if (special) return special[1];
      if (typeof text === 'string') {
        if (/^(default)$/i.test(text)) return o.default;
        if (/^(low|min|minimum)$/i.test(text)) return o.min;
        if (/^(high|max|maximum)$/i.test(text)) return o.max;
      }
      return NONE;
    }
    case 'set': case 'list': return Array.isArray(raw) ? raw.map((x) => (typeof x === 'object' ? x : String(x)))
      : typeof raw === 'object' ? Object.keys(raw).filter((k) => raw[k]) : String(raw).split(',').map((x) => x.trim()).filter(Boolean);
    case 'counter': return typeof raw === 'object' && !Array.isArray(raw) ? raw : Array.isArray(raw) ? Object.fromEntries(raw.map((k) => [k, 1])) : NONE;
    case 'text': return String(raw);
    default: return raw;
  }
}

export function fromFile(raw, o) {
  const weighted = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    && !(o?.fixed || ['dict', 'counter', 'set', 'list', 'plando', 'unknown'].includes(o?.kind));
  if (!o || !weighted) return single(raw, o);
  const rows = [];
  for (const [k, w] of Object.entries(raw)) {
    const value = single(k, o), weight = number(w);
    if (value === NONE || !(weight >= 0)) return NONE;
    const old = rows.find((r) => same(r[0], value));
    if (old) old[1] += weight; else rows.push([value, weight]);
  }
  const live = rows.filter((r) => r[1] > 0);
  if (!live.length) return NONE;
  // Templates list every choice with weight 0. With one choice left standing it's simply that value.
  return live.length === 1 ? live[0][0] : { $w: rows };
}

/**
 * Opens a file. Returns { players: [{ name, game, wants, section, extra, desc }], problems: [] }.
 * Values are turned into the editor's form by readOptions, once the game's options are loaded.
 */
export function openYaml(text) {
  const players = [], problems = [];
  let docs;
  try {
    docs = parseAllDocuments(text.replace(/^\uFEFF/, ''), { ...YAML11, uniqueKeys: false, prettyErrors: true });
  } catch (error) { return { players, problems: [String(error.message)] }; }
  for (const doc of Array.isArray(docs) ? docs : []) {
    if (doc.errors.length) { problems.push(doc.errors[0].message.split('\n')[0]); continue; }
    let data;
    try { data = doc.toJS({ maxAliasCount: 200 }); } catch (error) { problems.push(error.message); continue; }
    if (data === null || data === undefined) continue;
    if (typeof data !== 'object' || Array.isArray(data) || data.game === undefined) {
      problems.push("This file has no “game”, so it doesn't look like an Archipelago YAML."); continue;
    }
    const weights = typeof data.game === 'object' ? Object.entries(data.game).filter(([, w]) => w > 0).map(([g]) => g) : [String(data.game)];
    if (weights.length > 1) problems.push(`This file picks one of ${weights.length} games at random. Each one was opened as its own player.`);
    const names = typeof data.name === 'object' && data.name ? Object.keys(data.name).filter((n) => data.name[n] > 0) : [String(data.name ?? 'Player')];
    const { name, description, game, requires, ...rest } = data;
    for (const g of weights) {
      const section = data[g] && typeof data[g] === 'object' ? data[g] : {};
      const top = Object.fromEntries(Object.entries(rest).filter(([k]) => !weights.includes(k)));
      players.push({
        name: names[0] ?? 'Player', game: g, desc: typeof description === 'string' ? description : '', section,
        wants: requires?.game?.[g] !== undefined ? String(requires.game[g]) : null,
        extra: { ...(Object.keys(top).length ? { top } : {}), ...(requires?.plando ? { requires: { plando: requires.plando } } : {}) },
      });
    }
  }
  if (!players.length && !problems.length) problems.push('This file is empty.');
  return { players, problems };
}

/** Turns a file's option section into editor values, using the game's option list. */
export function readOptions(section, defs) {
  const opts = {}, game = {}, unknown = [], bad = [];
  const byId = new Map(eachOption(defs).map((o) => [o.id, o]));
  for (const [key, raw] of Object.entries(section)) {
    if (key === 'triggers') { game.triggers = raw; continue; }
    const id = key.replace(/^\+/, '');
    const o = byId.get(id);
    if (!o) { if (raw !== null) { opts[key] = raw; if (defs) unknown.push(key); } continue; }
    const value = fromFile(raw, o);
    if (value === NONE) { bad.push(o.name); continue; }
    if (!isDefault(value, o)) opts[id] = value;
  }
  return { opts, game, unknown, bad };
}

/** Plain-language problems with one player's options, before Archipelago would complain about them. */
export function checkOptions(player, defs) {
  const found = [];
  for (const [id, v] of Object.entries(player.opts)) {
    const o = findOption(defs, id);
    if (!o) { if (defs) found.push({ id, text: `“${id}” isn't an option in this version`, unknown: true }); continue; }
    const values = isWeighted(v) ? v.$w.filter((r) => r[1] > 0).map((r) => r[0]) : [v];
    if (isWeighted(v) && !values.length) found.push({ id, text: `${o.name}: every chance is 0%` });
    for (const x of values) {
      if (isRandom(x)) continue;
      if (o.kind === 'range' && (typeof x !== 'number' || ((x < o.min || x > o.max) && !o.special?.some((s) => s[1] === x)))) found.push({ id, text: `${o.name} must be between ${o.min} and ${o.max}` });
      if (o.kind === 'choice' && !o.choices.some((c) => c[0] === x)) found.push({ id, text: `${o.name}: “${x}” isn't a choice` });
      if ((o.kind === 'set' || o.kind === 'list') && o.keys && Array.isArray(x)) {
        const low = new Set(o.keys.map((k) => k.toLowerCase()));
        const wrong = x.filter((k) => !low.has(String(k).toLowerCase()));
        if (wrong.length) found.push({ id, text: `${o.name}: “${wrong[0]}” isn't on the list` });
      }
    }
  }
  return found;
}

/** Archipelago's rules for player names: 16 letters at most once {number} and friends are filled in. */
export function checkNames(players) {
  const out = {}, seen = new Map();
  for (const p of players) {
    const name = p.name.trim(), plain = name.replace(/\{(number|player)\}/gi, '1');
    if (!name) out[p.id] = 'Needs a player name';
    else if (plain.length > 16) out[p.id] = 'The name is over 16 letters';
    else if (/^(server|archipelago)$/i.test(name)) out[p.id] = 'Archipelago keeps that name for itself';
    else if (!/\{(number|NUMBER|player|PLAYER)\}/.test(name)) {
      const key = name.toLowerCase();
      if (seen.has(key)) { out[p.id] = 'Two players have this name'; out[seen.get(key)] = 'Two players have this name'; } else seen.set(key, p.id);
    }
  }
  return out;
}
