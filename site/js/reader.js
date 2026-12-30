let worker, next = 1;
const jobs = new Map();
const LIMIT = 120000;

function stop(reason) {
  worker?.terminate();
  worker = undefined;
  for (const job of jobs.values()) job.reject(new Error(reason));
  jobs.clear();
}

/** Reads an .apworld. Resolves to { game, version, defs: { groups, presets }, names, package }. */
export function readApworld(bytes, onStatus = () => {}) {
  if (!worker) {
    worker = new Worker(new URL('reader-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = () => stop("The .apworld reader couldn't start in this browser.");
    worker.onmessage = ({ data }) => {
      const job = jobs.get(data.id);
      if (!job) return;
      if (data.status) { job.onStatus(data.status); return; }
      jobs.delete(data.id);
      clearTimeout(job.timer);
      if (data.error) job.reject(new Error(data.error)); else job.resolve(data.result);
    };
  }
  return new Promise((resolve, reject) => {
    const id = next++;
    const timer = setTimeout(() => stop('That .apworld took too long to load.'), LIMIT);
    jobs.set(id, { resolve, reject, onStatus, timer });
    worker.postMessage({ id, bytes });
  }).then((result) => {
    const [world] = result.games;
    if (!world) throw new Error(Object.values(result.errors)[0] || "There's no game in that .apworld.");
    const { game, version, groups, presets, items, item_groups, locations, location_groups } = world;
    return { game, version, package: result.package, defs: { groups, presets }, names: { items, item_groups, locations, location_groups } };
  });
}
