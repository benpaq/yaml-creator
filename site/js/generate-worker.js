// Generates a multiworld with Archipelago's real code, in Python (Pyodide), off the page's own thread.
// One worker per multiworld, thrown away afterwards, so nothing is left over from the last one.
import { loadPyodide } from '../../node_modules/pyodide/pyodide.mjs';
import { unzipSync, strFromU8 } from 'fflate';

const base = new URL('../', self.location.href);
const say = (text) => postMessage({ status: text });

async function get(url, kind, what) {
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) throw new Error(`Couldn't download ${what}. Check your connection and try again.`);
  return response[kind]();
}

/** Which of Archipelago's own games an .apworld borrows code from. */
function borrowed(bytes) {
  const found = new Set();
  try {
    for (const data of Object.values(unzipSync(new Uint8Array(bytes), { filter: (f) => f.name.endsWith('.py') }))) for (const m of strFromU8(data).matchAll(/^\s*(?:from|import)\s+worlds\.(\w+)/gm)) found.add(m[1]);
  } catch { /* Archipelago says what's wrong with it later */ }
  return found;
}

self.onmessage = async ({ data: { data, yamls, files, games, playthrough = true } }) => {
  try {
    say('Starting Archipelago. The first time takes a few seconds');
    const from = (path) => new URL(path, data).href;
    const [py, core, index, ...scripts] = await Promise.all([
      loadPyodide({ indexURL: new URL('python/', base).href }),
      get(from('ap-core.zip'), 'arrayBuffer', 'Archipelago'), get(from('worlds/index.json'), 'json', 'the list of built-in games'),
      ...['entry.py', 'ap_extract.py', 'generator.py'].map((f) => get(new URL(`reader/${f}`, base), 'text', 'the generator')),
    ]);
    const custom = new Set(files.map((f) => f.file.replace(/\.apworld$/i, '')));
    const folders = new Set(), wanted = [...games.map((g) => index.games[g]).filter(Boolean), ...files.flatMap((f) => [...borrowed(f.bytes)])];
    const known = new Set(Object.values(index.games));
    while (wanted.length) { const f = wanted.pop(); if (known.has(f) && !folders.has(f) && !custom.has(f)) { folders.add(f); wanted.push(...(index.needs[f] ?? [])); } }
    if (folders.size) say('Downloading the built-in games');
    const packs = await Promise.all([...folders].map((f) => get(from(`worlds/${f}.zip`), 'arrayBuffer', f)));
    py.unpackArchive(core, 'zip', { extractDir: '/ap' });
    for (const pack of packs) py.unpackArchive(pack, 'zip', { extractDir: '/ap/worlds' });
    ['entry.py', 'ap_extract.py', 'generator.py'].forEach((f, i) => py.FS.writeFile(`/ap/${f}`, scripts[i]));
    for (const dir of ['/players', '/ap/custom_worlds']) py.FS.mkdirTree(dir);
    for (const y of yamls) py.FS.writeFile(`/players/${y.name}`, y.text);
    for (const f of files) py.FS.writeFile(`/ap/custom_worlds/${f.file}`, new Uint8Array(f.bytes));
    py.runPython("import sys\nsys.path.insert(0, '/ap')\nimport entry\nentry.setup()");
    // From here on strangers' code runs, so take the network away from it.
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'Worker', 'BroadcastChannel']) {
      try { Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false }); } catch { /* not in this browser */ }
    }
    py.globals.set('say', say);
    py.globals.set('playthrough', playthrough);
    const result = JSON.parse(py.runPython('import generator\ngenerator.generate(say, playthrough)'));
    if (result.error) { postMessage({ error: result.error }); return; }
    const bytes = py.FS.readFile(result.path);
    postMessage({ result: { name: result.name, files: result.files, players: result.players, bytes } }, [bytes.buffer]);
  } catch (error) {
    const lines = String(error?.message ?? error).trim().split('\n'), memory = /memory|allocation/i.test(lines.at(-1));
    postMessage({ error: { kind: memory ? 'memory' : 'error', text: memory ? 'The browser ran out of memory.' : lines.at(-1) } });
  }
};
