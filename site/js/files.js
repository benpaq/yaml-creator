// Custom .apworlds you add stay on this computer, in the browser's own database.
let opening;
function db() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('yaml-creator', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}
async function run(mode, work) {
  const store = (await db()).transaction('files', mode).objectStore('files');
  return new Promise((resolve, reject) => { const r = work(store); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}
export const putFile = (key, value) => run('readwrite', (s) => s.put(value, key)).catch(() => {});
export const getFile = (key) => run('readonly', (s) => s.get(key)).catch(() => undefined);

export async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}
