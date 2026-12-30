// Updating the Windows app: it looks for a new build every time it opens, and there's a button for it in the top bar.
// The app does the looking and the installing (app/src/Updater.cs). This is what you see. The website has none of it.
import { html, useEffect, useRef } from './lib.js';
import { state, set, notice, saveNow } from './store.js';
import { host } from './host.js';

// state.update: { step: 'looking' | 'ask' | 'later' | 'going' | 'failed', build, current, why }
const step = (patch) => set({ update: { ...state.update, ...patch } });

/** Looks for a newer build and opens the pop-up if there is one. Only says "nothing new" or "no internet" when asked. */
export async function lookForUpdate(asked) {
  if (['looking', 'going'].includes(state.update?.step)) return;
  set({ update: { step: 'looking' } });
  try {
    const found = await host.call('checkUpdate');
    if (found.build > found.current) { set({ update: { step: 'ask', ...found } }); return; }
    set({ update: null });
    if (asked) notice(`You're on the newest version, build ${found.current}.`);
  } catch (e) {
    set({ update: null });
    if (asked) notice(e.message, 'bad');
  }
}

async function install() {
  step({ step: 'going' });
  saveNow();
  try { await host.call('installUpdate'); } catch (e) { step({ step: 'failed', why: e.message }); }
}

export function UpdateButton() {
  const u = state.update;
  if (u?.step === 'later') return html`<button class="main get" onClick=${() => step({ step: 'ask' })}>Update ready</button>`;
  return html`<button class="second" disabled=${u?.step === 'looking'} onClick=${() => lookForUpdate(true)}>${u?.step === 'looking' ? 'Checking…' : 'Check for updates'}</button>`;
}

export function UpdateBox() {
  const u = state.update, open = ['ask', 'going', 'failed'].includes(u?.step), yes = useRef();
  const later = () => { if (state.update.step !== 'going') step({ step: 'later' }); };
  useEffect(() => {
    if (!open) return undefined;
    const back = document.activeElement, key = (e) => { if (e.key === 'Escape') later(); };
    yes.current?.focus(); addEventListener('keydown', key);
    return () => { removeEventListener('keydown', key); back?.focus?.(); };
  }, [open]);
  if (!open) return null;
  return html`<div class="veil"><div class="card2 ask update" role="dialog" aria-modal="true" aria-labelledby="up1"><h2 id="up1">${{ ask: 'An update is available', going: 'Updating YAML Creator', failed: "The update didn't work" }[u.step]}</h2>
    ${u.step === 'going' ? html`<p role="status"><span class="spin"></span>Downloading build ${u.build}. YAML Creator will close and open again by itself.</p>`
      : html`<p>${u.step === 'failed' ? `${u.why} You can keep using build ${u.current} for now.` : `Build ${u.build} is out and you have build ${u.current}. It only takes a moment, and your multiworld will be right where you left it.`}</p>
        <div class="line"><button class="main" ref=${yes} onClick=${install}>${u.step === 'failed' ? 'Try again' : 'Update now'}</button><button class="second" onClick=${later}>Later</button></div>`}</div></div>`;
}
