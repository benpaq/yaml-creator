// Runs Python (Pyodide) off the page's own thread, to read .apworld files with Archipelago's real code.
// Python here has no access to the computer's files, and the page gets nothing back but text.
import { loadPyodide } from '../../node_modules/pyodide/pyodide.mjs';

const base = new URL('../', self.location.href);
let python;

async function start(say) {
  say('Starting the .apworld reader. The first time takes a few seconds…');
  const get = async (path, kind) => {
    const response = await fetch(new URL(path, base));
    if (!response.ok) throw new Error(`Couldn't load ${path} (${response.status})`);
    return response[kind]();
  };
  const [py, core, entry, extract] = await Promise.all([
    loadPyodide({ indexURL: new URL('python/', base).href }),
    get('data/ap-core.zip', 'arrayBuffer'), get('reader/entry.py', 'text'), get('reader/ap_extract.py', 'text'),
  ]);
  py.unpackArchive(core, 'zip', { extractDir: '/ap' });
  py.FS.writeFile('/ap/entry.py', entry);
  py.FS.writeFile('/ap/ap_extract.py', extract);
  py.runPython("import sys\nsys.path.insert(0, '/ap')\nimport entry\nentry.setup()");
  // From here on only strangers' code runs, so take the network away from it.
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'Worker', 'BroadcastChannel']) {
    try { Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false }); } catch { /* not in this browser */ }
  }
  return py;
}

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  const { id, bytes } = data;
  queue = queue.then(async () => {
    try {
      const say = (text) => postMessage({ id, status: text });
      python ??= start(say);
      const py = await python.catch((error) => { python = undefined; throw error; });
      say('Reading its options…');
      py.FS.writeFile('/tmp/upload.apworld', new Uint8Array(bytes));
      postMessage({ id, result: JSON.parse(py.runPython("import entry\nentry.extract('/tmp/upload.apworld')")) });
    } catch (error) {
      const lines = String(error?.message ?? error).trim().split('\n');
      postMessage({ id, error: lines.at(-1).replace(/^\w+(Error|Exception): /, '') });
    }
  });
};
