// The list of games and, for each one, its versions and options.
import { dataUrl, host } from './host.js';
import { roomsUrl } from './config.js';
import { readApworld } from './reader.js';
import { getFile, putFile, sha256 } from './files.js';

const CACHE = 'yaml-creator-data';
async function getJson(path, fixed = false) {
  const url = new URL(dataUrl + path, location.href).href;
  const cache = await globalThis.caches?.open(CACHE).catch(() => null);
  if (fixed) { const kept = await cache?.match(url); if (kept) return kept.json(); }  // named by content, so never out of date
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000), cache: fixed ? 'default' : 'no-cache' });
    if (!response.ok) throw new Error(`${response.status}`);
    cache?.put(url, response.clone()).catch(() => {});
    return await response.json();
  } catch (error) {
    const kept = await cache?.match(url);
    if (kept) return kept.json();
    throw new Error(navigator.onLine === false ? "You're offline, and this hasn't been loaded before." : `Couldn't load ${path} (${error.message}).`);
  }
}

export const catalog = { games: [], ap: null, generated: null, byName: new Map(), ready: false, error: null };
const clean = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

export async function loadCatalog() {
  const data = await getJson('catalog.json');
  Object.assign(catalog, data, { ready: true, error: null });
  catalog.byName = new Map();
  for (const g of catalog.games) for (const name of [g.n, g.game, g.core?.game]) if (name && !catalog.byName.has(clean(name))) catalog.byName.set(clean(name), g);
  // The exact in-game name always wins over a sheet title that happens to look the same.
  for (const g of catalog.games) for (const name of [g.core?.game, g.game]) if (name) { const old = catalog.byName.get(clean(name)); if (!old?.core || g.core) catalog.byName.set(clean(name), g); }
  return catalog;
}
/** The sheet's entry for a player's game, also for games that were added by their sheet name. */
export const entryOf = (player) => (player.src?.type === 'index' && catalog.games.find((g) => g.id === player.src.id)) || findGame(player.game) || (player.src?.n && findGame(player.src.n)) || null;
export const findGame = (name) => catalog.byName.get(clean(name));
/** Every entry a player's versions can come from: the one it uses now, the sheet's, and what's shared with everyone. */
export const sourcesOf = (player) => [...new Set([findGame(player.game), entryOf(player), ...catalog.games.filter((g) => g.sh && g.game === player.game)])].filter((g) => g?.id);

const lists = new Map();
export function versionsOf(id) {
  if (!lists.has(id)) lists.set(id, getJson(`versions/${encodeURIComponent(id)}.json`).catch((e) => { lists.delete(id); throw e; }));
  return lists.get(id);
}

/** What a new player gets when a game is added: the version that ships with Archipelago, or the newest release. */
export function firstSource(entry, version) {
  if (version === undefined && entry.core) return { type: 'core' };
  if (!entry.id) return entry.core ? { type: 'core' } : {};
  if (version === 'core') return { type: 'core' };
  return { type: 'index', id: entry.id, v: version ?? entry.v[entry.best ?? 0] };
}
export function sourceLabel(src) {
  if (src?.type === 'core') return `built into Archipelago ${catalog.ap ?? ''}`.trim();
  if (src?.type === 'index') return src.v;
  if (src?.type === 'custom') return src.version ? `${src.version} (your file)` : 'Your file';
  return src?.type === 'page' ? 'needs its .apworld' : 'no version picked';
}
export function newerThan(player) {
  if (player.src?.type !== 'index') return null;
  const entry = catalog.games.find((g) => g.id === player.src.id);
  if (!entry) return null;
  const best = entry.v[entry.best ?? 0], mine = entry.v.indexOf(player.src.v);
  return mine > (entry.best ?? 0) || (mine < 0 && best) ? best : null;
}

/** The file itself. The app downloads it from its release page; the website has to ask the rooms server. */
export async function apworldBytes(id, release) {
  const kept = await getFile(`apworld:${release.sha256}`);
  if (kept) return kept;
  let bytes;
  if (host) {
    const { url } = await host.call('download', { url: release.url, sha256: release.sha256 });
    bytes = await (await fetch(url)).arrayBuffer();
  } else {
    const response = await fetch(`${roomsUrl}/apworld/${encodeURIComponent(id)}/${release.sha256}`, { signal: AbortSignal.timeout(120000) }).catch(() => null);
    if (!response?.ok) throw new Error('The website could not download this file for you.');
    bytes = await response.arrayBuffer();
  }
  if (await sha256(bytes) !== release.sha256) throw new Error("The download doesn't match its checksum, so it wasn't used.");
  putFile(`apworld:${release.sha256}`, bytes);
  return bytes;
}

const loaded = new Map();  // key -> { state: 'loading'|'ready'|'error', defs, names, version, text }
let changed = () => {};
export const onDefs = (fn) => { changed = fn; };

function keyOf(player) {
  const s = player.src ?? {};
  return s.type === 'core' ? `core:${player.game}` : s.type === 'index' ? `index:${s.id}:${s.v}` : s.type === 'custom' ? `custom:${s.h}` : s.type === 'page' ? `page:${s.n}` : '';
}

async function load(player, doc, say) {
  const s = player.src ?? {};
  if (s.type === 'custom') {
    const shared = doc.defs[s.h] ?? await getFile(`defs:${s.h}`);
    if (!shared) throw Object.assign(new Error('gone'), { text: `This game uses ${player.byName || 'somebody'}'s own .apworld. Add the same file here to edit it.` });
    return { defs: shared.defs, names: shared.names ?? (await getFile(`defs:${s.h}`))?.names, version: s.version };
  }
  if (s.type === 'page') throw Object.assign(new Error('page'), { text: 'This game has to be downloaded by hand.', byHand: true });
  let ref, version;
  if (s.type === 'core') {
    ref = findGame(player.game)?.core;
    version = ref?.version;
  } else if (s.type === 'index') {
    const release = (await versionsOf(s.id)).find((r) => r.v === s.v);
    if (!release) throw Object.assign(new Error('gone'), { text: `Version ${s.v} isn't on the list any more. Pick another one.` });
    if (release.opt) { ref = release; version = release.wv; }
    else {
      const kept = await getFile(`defs:${release.sha256}`);
      if (kept) return { defs: kept.defs, names: kept.names, version: kept.version };
      say('Downloading the .apworld…');
      let bytes;
      try { bytes = await apworldBytes(s.id, release); } catch (e) {
        throw Object.assign(e, { text: release.error ? `This version doesn't load in Archipelago ${catalog.ap}: ${release.error}` : `This version hasn't been read yet. ${e.message} Download the .apworld and drop it on this page instead.`, link: release.url });
      }
      const world = await readApworld(bytes, say);
      putFile(`defs:${release.sha256}`, world);
      return world;
    }
  }
  if (!ref?.opt) throw Object.assign(new Error('none'), { text: 'Pick a version, or add the .apworld file yourself.' });
  const defs = await getJson(`options/${ref.opt}.json`, true);
  return { defs, version, namesRef: ref.names };
}

/** A game's options. Starts loading them the first time it's asked. */
export function defsFor(player, doc) {
  const key = keyOf(player);
  if (!key) return { state: 'error', text: 'Pick a version, or add the .apworld file yourself.' };
  let entry = loaded.get(key);
  if (!entry || (entry.state === 'error' && player.src.type === 'custom' && doc.defs[player.src.h])) {
    entry = { state: 'loading', text: 'Loading its options…' };
    loaded.set(key, entry);
    const say = (text) => { entry.text = text; changed(); };
    entry.promise = load(player, doc, say).then((r) => Object.assign(entry, r, { state: 'ready' }), (e) => Object.assign(entry, { state: 'error', text: e.text || e.message, link: e.link, byHand: e.byHand })).then(() => { changed(); return entry; });
  }
  return entry;
}
export async function waitForDefs(player, doc) { const e = defsFor(player, doc); return e.promise ? e.promise : e; }
export function retryDefs(player) { loaded.delete(keyOf(player)); changed(); }

/** Item and location names, only fetched when a list that needs them is opened. */
export function namesFor(entry) {
  if (entry.names) return entry.names;
  if (entry.namesRef && !entry.namesLoading) {
    entry.namesLoading = true;
    getJson(`names/${entry.namesRef}.json`, true).then((n) => { entry.names = n; changed(); }, () => { entry.namesLoading = false; });
  }
  return null;
}

export async function addCustom(file, say) {
  const bytes = await file.arrayBuffer();
  const world = await readApworld(bytes.slice(0), say);
  const h = (await sha256(bytes)).slice(0, 24);
  const kept = { game: world.game, version: world.version, file: `${world.package}.apworld`, defs: world.defs, names: world.names };
  await putFile(`defs:${h}`, kept);
  await putFile(`custom:${h}`, bytes);
  return { h, ...kept };
}
