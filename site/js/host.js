// The Windows app shows this same page and gives it a few extra abilities: writing into the Archipelago
// folder, downloading .apworlds straight from GitHub, updating itself. On the website `host` is null.
import { SITE } from './config.js';

const view = globalThis.chrome?.webview;
let next = 1;
const waiting = new Map(), listeners = new Map();

view?.addEventListener('message', ({ data }) => {
  if (data.event) { listeners.get(data.event)?.(data.value); return; }
  const job = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.error !== undefined) job?.reject(new Error(data.error)); else job?.resolve(data.result);
});

export const host = view ? {
  call(cmd, args = {}) {
    return new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); view.postMessage({ id, cmd, args }); });
  },
  on(event, fn) { listeners.set(event, fn); },
} : null;

export const dataUrl = host ? `${SITE}/data/` : 'data/';

export function openLink(event) {
  if (!host) return;
  event.preventDefault();
  host.call('open', { url: event.currentTarget.href }).catch(() => {});
}

export function saveFile(name, data) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
