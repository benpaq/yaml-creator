import { html, render, useReducer, useEffect, useState, useRef } from './lib.js';
import { state, set, subscribe, begin, change, undo, redo, room, startRoom, joinRoom, leaveRoom, setMe, goTo, notice, takeFiles, newMultiworld, recentList, openRecent, forgetRecent } from './store.js';
import { playerList } from './doc.js';
import { loadCatalog, catalog } from './catalog.js';
import { Games } from './games.js';
import { Options } from './options.js';
import { Export } from './export.js';
import { host, openLink } from './host.js';
import { SITE, BUILD } from './config.js';

const VIEWS = [['games', 'Games'], ['options', 'Options'], ['export', 'Export']];
const Link = ({ to, children, cls }) => html`<a class=${cls} href=${to} target="_blank" rel="noreferrer" onClick=${openLink}>${children}</a>`;

/** Closes a pop-up when you click elsewhere or press Escape. */
function useAway(open, close) {
  const box = useRef();
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) close(); }, key = (e) => { if (e.key === 'Escape') close(); };
    addEventListener('pointerdown', away); addEventListener('keydown', key);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', key); };
  }, [open]);
  return box;
}

const whereIs = (at) => { const p = at?.p && state.doc.players[at.p]; return !at?.v ? 'Just joined' : at.v === 'games' ? 'Browsing games' : at.v === 'export' ? 'On Export' : p ? `In ${p.game}` : 'On Options'; };

function People() {
  const { people } = state.room, shown = people.slice(0, 3), rest = people.slice(3);
  return html`${shown.map((p) => html`<button class="person" key=${p.id} title=${state.follow === p.id ? `Stop following ${p.n}` : `Follow ${p.n}`} aria-pressed=${state.follow === p.id} onClick=${() => { const on = state.follow !== p.id; set({ follow: on ? p.id : null }); if (on) goTo(p); }}>
    <i style=${`background:${p.c}`}>${p.n[0]?.toUpperCase()}</i><span><b>${p.n}</b><small>${state.follow === p.id ? 'Following' : whereIs(p.at)}</small></span></button>`)}
    ${rest.length > 0 && html`<span class="dim" title=${rest.map((p) => p.n).join(', ')}>+${rest.length}</span>`}`;
}

function Invite() {
  const [open, setOpen] = useState(false), [code, setCode] = useState(''), box = useAway(open, () => setOpen(false));
  const { state: s, code: at, you } = state.room, link = `${SITE}/#${at}`;
  return html`<div class="pop" ref=${box}><button class=${s === 'off' ? 'second' : `second ${s}`} aria-expanded=${open} onClick=${() => setOpen(!open)}>${s === 'on' ? 'Live' : s === 'lost' ? 'Reconnecting…' : s === 'connecting' ? 'Connecting…' : 'Invite'}</button>
    ${open && html`<div class="card2"><b>Edit this multiworld together</b><p>Friends can join from the website or the app. No account needed.</p>
      <label class="field">Your name<input type="text" maxlength="24" value=${state.me} placeholder="Guest" onInput=${(e) => setMe(e.target.value)} /></label>
      ${at ? html`<div class="code1">${link.replace('https://', '')}</div><button class="main" onClick=${() => navigator.clipboard.writeText(link).then(() => notice('Link copied. Send it to your friends.'), () => notice(`Copy this yourself: ${link}`))}>Copy link</button>
          <label class="check"><input type="checkbox" checked=${state.doc.own} disabled=${!you?.host} onChange=${(e) => change([{ t: 'own', v: e.target.checked }])} />People can only change their own games</label>
          ${!you?.host && html`<p class="dim">Only the person who made the room can change that.</p>`}
          <button class="link" onClick=${() => { leaveRoom(); setOpen(false); }}>Leave the room</button>`
        : html`<button class="main" disabled=${s !== 'off'} onClick=${startRoom}>${s === 'off' ? 'Start a room' : 'Connecting…'}</button>
          <form class="line" onSubmit=${(e) => { e.preventDefault(); joinRoom(code); }}><input type="text" aria-label="Room link or code" placeholder="Or paste a room link" value=${code} onInput=${(e) => setCode(e.target.value)} /><button class="second" disabled=${!code.trim()}>Join</button></form>`}
    </div>`}</div>`;
}

function Project() {
  const [open, setOpen] = useState(false), box = useAway(open, () => setOpen(false)), list = open ? recentList() : [];
  return html`<div class="pop project" ref=${box}><input type="text" aria-label="Multiworld name" maxlength="80" value=${state.doc.name} onInput=${(e) => change([{ t: 'name', v: e.target.value }])} />
    <button class="caret" aria-label="Your multiworlds" aria-expanded=${open} onClick=${() => setOpen(!open)}><svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg></button>
    ${open && html`<div class="card2 left"><button class="second" onClick=${() => { newMultiworld(); setOpen(false); }}>New multiworld</button>
      ${list.length ? list.map((r) => html`<div class="recent"><button class="plain" onClick=${() => { openRecent(r); setOpen(false); }}><b>${r.doc.name || 'Unnamed'}</b><small>${playerList(r.doc).slice(0, 3).map((p) => p.game).join(', ')}${playerList(r.doc).length > 3 ? '…' : ''}</small></button><button class="x" aria-label=${`Forget ${r.doc.name}`} onClick=${() => forgetRecent(r.id)}>×</button></div>`) : html`<p class="dim">Multiworlds you’ve worked on show up here.</p>`}</div>`}</div>`;
}

function About() {
  const [open, setOpen] = useState(false), box = useAway(open, () => setOpen(false));
  return html`<div class="pop about" ref=${box}><button class="q" aria-label="About and credits" aria-expanded=${open} onClick=${() => setOpen(!open)}>?</button>
    ${open && html`<div class="card2"><b>YAML Creator</b><p>A fan-made tool. It isn't made or approved by the Archipelago team.</p>
      <p>Game list: <${Link} to="https://docs.google.com/spreadsheets/d/1iuzDTOAvdoNe8Ne8i461qGNucg5OuEoF-Ikqs8aUQZw/edit?gid=58422002">Archipelago Games Sheet<//>. Versions: <${Link} to="https://github.com/silasary/apworlds">silasary's APWorld index<//>. The .apworld reader builds on <${Link} to="https://github.com/zBrozen/Archi_Yaml_Manager">zBrozen's work<//> (MIT).</p>
      <p>The Archipelago logo © 2022 by Krista Corkos and Christopher Wilson, <${Link} to="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0<//>.</p>
      <p class="dim">List updated ${catalog.generated ? new Date(catalog.generated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'not yet'}. Build ${BUILD}.</p>
      ${host && html`<button class="second" onClick=${() => host.call('checkUpdate', { ask: true }).then((r) => r?.latest && notice("You're on the newest version."), (e) => notice(e.message, 'bad'))}>Check for updates</button>`}</div>`}</div>`;
}

/** Other people's cursors, pinned to the same option or game they're pointing at, whatever size their window is. */
function Cursors() {
  const [, tick] = useReducer((n) => n + 1, 0);
  const wanted = state.room.people.filter((p) => p.at?.a && p.at.v === state.view && (state.view !== 'options' || p.at.p === state.sel));
  useEffect(() => {
    if (!wanted.length) return undefined;
    const move = () => requestAnimationFrame(tick);
    document.addEventListener('scroll', move, true); addEventListener('resize', move);
    const late = setTimeout(tick, 50);
    return () => { document.removeEventListener('scroll', move, true); removeEventListener('resize', move); clearTimeout(late); };
  }, [wanted.length, state.view, state.sel, state.group, state.q]);
  return html`<div class="cursors" aria-hidden="true">${wanted.map((p) => {
    const el = document.querySelector(`[data-a="${CSS.escape(p.at.a)}"]`), box = el?.getBoundingClientRect();
    const pane = el?.closest('.pane')?.getBoundingClientRect();
    if (!box?.width) return null;
    const x = box.left + box.width * (p.at.x ?? 0.5), y = box.top + box.height * (p.at.y ?? 0.5);
    if (pane && (y < pane.top - 4 || y > pane.bottom || x > pane.right)) return null;
    return html`<div class="cursor" key=${p.id} style=${`transform:translate(${x}px,${y}px);--who:${p.c}`}><svg width="22" height="24" viewBox="0 0 22 24"><path d="M2 2l17 9-8 2-4 8z" /></svg><span>${p.n}</span></div>`;
  })}</div>`;
}

function Welcome() {
  const [name, setName] = useState(state.me);
  if (!state.asked) return null;
  const go = (e) => { e.preventDefault(); const code = state.asked; setMe(name.trim()); set({ asked: null }); joinRoom(code); };
  return html`<div class="veil"><form class="card2 ask" role="dialog" aria-label="Join the room" onSubmit=${go}><b>Join ${state.asked}</b><p>What should the others call you?</p><input type="text" aria-label="Your name" maxlength="24" autofocus value=${name} placeholder="Guest" onInput=${(e) => setName(e.target.value)} /><button class="main">Join the room</button></form></div>`;
}

function App() {
  const [, tick] = useReducer((n) => n + 1, 0);
  const [drag, setDrag] = useState(false);
  useEffect(() => subscribe(tick), []);
  useEffect(() => {
    let depth = 0;
    const has = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const on = { dragenter: (e) => { if (has(e)) { depth++; setDrag(true); } }, dragleave: (e) => { if (has(e) && --depth <= 0) setDrag(false); }, dragover: (e) => { if (has(e)) e.preventDefault(); }, drop: (e) => { if (!has(e)) return; e.preventDefault(); depth = 0; setDrag(false); takeFiles([...e.dataTransfer.files]); },
      keydown: (e) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
        const typing = /^(textarea)$/i.test(e.target.tagName) || (e.target.tagName === 'INPUT' && /^(text|search|number)$/.test(e.target.type));
        const k = e.key.toLowerCase();
        if (typing) return;
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
      },
      hashchange: () => { const c = location.hash.slice(1); if (c && c !== state.room.code) joinRoom(c); },
      wheel: () => { if (state.follow) set({ follow: null }); },
      pointermove: (e) => {
        if (state.room.state !== 'on') return;
        const el = e.target.closest?.('[data-a]'), box = el?.getBoundingClientRect(), tab = document.querySelector('.tabs [aria-pressed=true]')?.dataset.a;
        room.at({ v: state.view, ...(state.view === 'options' ? { p: state.sel, g: tab?.slice(4) } : {}), ...(el ? { a: el.dataset.a, x: +((e.clientX - box.left) / box.width).toFixed(3), y: +((e.clientY - box.top) / box.height).toFixed(3) } : {}) });
      } };
    for (const [k, f] of Object.entries(on)) addEventListener(k, f, k === 'wheel' ? { passive: true } : undefined);
    return () => { for (const [k, f] of Object.entries(on)) removeEventListener(k, f); };
  }, []);
  // Moving to another screen counts too, even with the mouse still.
  useEffect(() => { if (state.room.state === 'on') room.at({ v: state.view, ...(state.view === 'options' ? { p: state.sel } : {}) }); }, [state.view, state.sel, state.room.state]);
  const View = { games: Games, options: Options, export: Export }[state.view];
  return html`<header><span class="brand"><img src="img/ap-icon.png" alt="" width="35" height="36" /><span><img src="img/ap-wordmark.png" alt="Archipelago" width="145" height="30" /><small>YAML Creator</small></span></span>
      <${Project} /><nav aria-label="Steps">${VIEWS.map(([v, l]) => html`<button aria-current=${state.view === v ? 'page' : undefined} onClick=${() => set({ view: v, follow: null })}>${l}</button>`)}</nav>
      <span class="gap"></span><${People} /><${Invite} />${!host && html`<${Link} cls="get" to="https://downloads.armeniabot.com">Get the Windows app<//>`}<${About} /></header>
    <${View} />
    ${state.busy && html`<div class="toast busy" role="status"><span class="spin"></span>${state.busy}</div>`}
    ${!state.busy && state.notice && html`<div class=${`toast ${state.notice.kind}`} role="status">${state.notice.text}${state.notice.action && html`<button class="link" onClick=${() => { state.notice.action.run(); set({ notice: null }); }}>${state.notice.action.label}</button>`}<button class="x" aria-label="Close" onClick=${() => set({ notice: null })}>×</button></div>`}
    ${drag && html`<div class="veil drop"><b>Drop YAMLs or .apworlds anywhere</b></div>`}<${Cursors} /><${Welcome} />`;
}

state.apVersion = null;
const root = document.getElementById('app');
root.textContent = '';
render(html`<${App} />`, root);
loadCatalog().then(() => { state.apVersion ??= catalog.ap; set({}); }, (e) => { catalog.error = e.message; set({}); }).then(begin);
if (host) {
  host.call('info').then((i) => { set({ archipelago: i.archipelago }); if (i.archipelago?.version) set({ apVersion: i.archipelago.version }); }, () => {});
  host.on('files', (files) => takeFiles(files.map((f) => new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name))));
}
