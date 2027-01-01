// Starts a generation, follows it, and can stop it. The work itself is in generate-worker.js.
import { dataUrl } from './host.js';

/** Resolves to { name, files, players, bytes }. Errors carry { kind, game } so the page can say what to do. */
export function generate({ yamls, files, games, playthrough }, onStatus) {
  const worker = new Worker(new URL('generate-worker.js', import.meta.url), { type: 'module' });
  let stop;
  const done = new Promise((resolve, reject) => {
    const fail = (e) => reject(Object.assign(new Error(e.text), e));
    stop = () => fail({ kind: 'stopped', text: 'Stopped.' });
    worker.onerror = () => fail({ kind: 'error', text: "The generator couldn't start in this browser." });
    worker.onmessage = ({ data }) => { if (data.status) onStatus(data.status); else if (data.error) fail(data.error); else resolve(data.result); };
    worker.postMessage({ data: new URL(dataUrl, location.href).href, yamls, files, games: [...new Set(games)], playthrough });
  }).finally(() => worker.terminate());
  return { done, stop };
}
