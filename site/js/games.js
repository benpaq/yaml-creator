// The game list, from the Archipelago Games Sheet.
import { html, useRef } from './lib.js';
import { state, setGames, addGame, takeFiles, customList, useCustom } from './store.js';
import { playerList } from './doc.js';
import { catalog } from './catalog.js';
import { openLink } from './host.js';

const STABILITY = ['Stable', 'Unstable', 'Broken on Main'], PR = ['Core', 'In Review', 'Not PRing', ''];
const prName = (p) => p || 'None listed';
const TONE = { Stable: 'good', Unstable: 'warn', 'Broken on Main': 'bad' };
const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
const initials = (s) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => (/^\d+$/.test(w) ? w : w[0])).join('').toLowerCase();
const Link = ({ to, children }) => html`<a href=${to} target="_blank" rel="noreferrer" onClick=${openLink}>${children}</a>`;

function Details({ g }) {
  const groups = [['Download pages', g.l], ['Setup', g.g], ['Help', g.d]].filter((x) => x[1]?.length);
  return html`<div class="more">${groups.map(([t, links]) => html`<span>${t}: ${links.map(([l, u], i) => html`${i > 0 && ', '}<${Link} to=${u}>${l}<//>`)}</span>`)}
    ${g.ai && html`<span>AI use, as listed on the sheet: ${g.ai}</span>`}${g.v && html`<span>${g.v.length} version${g.v.length > 1 ? 's' : ''} to pick from</span>`}</div>`;
}

function GameRow({ g }) {
  const s = state.games, open = s.open === g.n;
  const has = playerList(state.doc).filter((p) => [g.core?.game, g.game].includes(p.game)).length;
  const picked = s.ver[g.n] ?? (g.core ? 'core' : g.v?.[g.best ?? 0]);
  const list = [...(g.core ? [['core', `Built in${g.core.version ? ` (${g.core.version})` : ''}`]] : []), ...(g.v ?? []).map((v, i) => [v, i === (g.best ?? 0) ? `${v} (newest)` : v])];
  const page = g.l?.[0]?.[1], discord = /discord\.com/.test(page ?? '');
  return html`<tr data-a=${`game:${g.n}`}>
    <th scope="row"><button class="plain" aria-expanded=${open} onClick=${() => setGames({ open: open ? null : g.n })}>${g.n}</button>${g.a ? html`<span class="pill">18+</span>` : null}
      ${g.t && html`<small class=${open ? '' : 'clip'}>${g.t}</small>`}${open && html`<${Details} g=${g} />`}</th>
    <td class=${TONE[g.s] ?? ''}>${g.s}</td><td>${prName(g.p)}</td>
    <td>${list.length > 1 ? html`<select aria-label=${`${g.n} version`} value=${picked} onChange=${(e) => setGames({ ver: { ...s.ver, [g.n]: e.target.value } })}>${list.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select>` : list.length ? html`<span class="dim">${list[0][1]}</span>` : html`<span class="dim">${discord ? 'Only on Discord' : page ? 'On its own page' : 'No download listed'}</span>`}</td>
    <td>${list.length ? html`<button class="add" onClick=${() => addGame(g, picked)}>${has ? 'Add another' : 'Add'}</button>` : page ? html`<${Link} to=${page}>Open page<//>` : null}</td></tr>`;
}

export function Games() {
  const s = state.games, file = useRef();
  if (!catalog.ready) return html`<main class="pane blank">${catalog.error ? html`<h1>The game list didn't load</h1><p>${catalog.error}</p><button class="main" onClick=${() => location.reload()}>Try again</button>` : html`<p class="note"><span class="spin"></span>Loading the game list…</p>`}</main>`;
  const term = norm(s.q), short = s.q.trim().toLowerCase();
  const pool = catalog.games.filter((g) => (s.adult || !g.a) && (!term || norm(g.n).includes(term) || norm(g.game ?? '').includes(term) || (short.length > 1 && initials(g.n).startsWith(short))));
  const count = (k, v) => pool.filter((g) => g[k] === v).length;
  const shown = pool.filter((g) => (!s.s.length || s.s.includes(g.s)) && (!s.p.length || s.p.includes(g.p)));
  const flip = (k, v) => setGames({ [k]: s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v], lim: {} });
  const buckets = new Map();
  const orderS = (x) => (STABILITY.indexOf(x) + 9) % 9, orderP = (x) => PR.indexOf(x);
  for (const g of shown) {
    const key = s.by === 0 ? `${orderS(g.s)}` : s.by === 1 ? `${orderP(g.p)}` : `${orderS(g.s)}${orderP(g.p)}`;
    if (!buckets.has(key)) buckets.set(key, { key, t: s.by === 0 ? g.s : s.by === 1 ? prName(g.p) : `${g.s}, ${g.p || 'none listed'}`, rows: [] });
    buckets.get(key).rows.push(g);
  }
  const sections = [...buckets.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  const chip = (on, label, go) => html`<button class="chip" aria-pressed=${on} onClick=${go}>${label}</button>`;
  const step = sections.length === 1 ? 40 : s.by === 2 ? 6 : 10;
  const mine = customList().filter((c) => !term || norm(c.game).includes(term));
  return html`<main class="pane games">
    <div class="filters"><div class="titles"><h1>Games</h1><span class="dim">${shown.length} shown, from the <${Link} to="https://docs.google.com/spreadsheets/d/1iuzDTOAvdoNe8Ne8i461qGNucg5OuEoF-Ikqs8aUQZw/edit?gid=58422002">Archipelago Games Sheet<//></span>
      <label class="check"><input type="checkbox" checked=${s.adult} onChange=${(e) => setGames({ adult: e.target.checked })} />Show 18+</label>
      <input type="search" aria-label="Search games" placeholder="Search games" value=${s.q} onInput=${(e) => setGames({ q: e.target.value, lim: {} })} />
      <button class="second" onClick=${() => file.current.click()}>Add custom .apworld</button>
      <input ref=${file} type="file" multiple accept=".apworld" class="vh" tabindex="-1" aria-label="Add custom .apworld" onChange=${(e) => { const f = [...e.target.files]; e.target.value = ''; takeFiles(f); }} /></div>
      <div class="chips"><div role="group" aria-label="Stability"><span class="dim">Stability</span>${STABILITY.map((x) => chip(s.s.includes(x), `${x} ${count('s', x)}`, () => flip('s', x)))}</div>
        <div role="group" aria-label="PR status"><span class="dim">PR status</span>${PR.map((x) => chip(s.p.includes(x), `${prName(x)} ${count('p', x)}`, () => flip('p', x)))}</div>
        <div role="group" aria-label="Group by"><span class="dim">Group by</span>${['Stability', 'PR status', 'Both'].map((x, i) => chip(s.by === i, x, () => setGames({ by: i, lim: {} })))}</div>
      </div></div>
    ${mine.length > 0 && html`<section><h2>Your .apworlds</h2><div class="scroll"><table><tbody>${mine.map((c) => html`<tr><th scope="row">${c.game}<small>${c.file}</small></th><td colspan="3">${c.version ?? ''}</td><td><button class="add" onClick=${() => useCustom(c)}>Add</button></td></tr>`)}</tbody></table></div></section>`}
    ${!shown.length && html`<p class="note">No games match. Clear a filter, or add the .apworld yourself.</p>`}
    ${sections.map((b) => { const lim = s.lim[b.key] ?? step, rest = b.rows.length - lim; return html`<section key=${b.key}><h2>${b.t} <span class="dim">${b.rows.length} ${b.rows.length === 1 ? 'game' : 'games'}</span></h2>
      <div class="scroll"><table><thead><tr><th scope="col">Game</th><th scope="col">Stability</th><th scope="col">PR status</th><th scope="col">Version</th><th scope="col"><span class="vh">Add</span></th></tr></thead>
      <tbody>${b.rows.slice(0, lim).map((g) => html`<${GameRow} key=${g.n} g=${g} />`)}</tbody></table></div>
      ${rest > 0 && html`<button class="link" onClick=${() => setGames({ lim: { ...s.lim, [b.key]: lim + 50 } })}>Show ${Math.min(50, rest)} more</button>`}</section>`; })}
  </main>`;
}
