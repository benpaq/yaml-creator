// The game list, from the Archipelago Games Sheet.
import { html, memo, useRef, useEffect } from './lib.js';
import { state, set, setGames, addGame, takeFiles, replaceApworld, customList, useCustom, select } from './store.js';
import { playerList } from './doc.js';
import { catalog, entryOf } from './catalog.js';
import { openLink } from './host.js';
import { Cover, GameLinks, ByHand } from './cover.js';

const STABILITY = ['Stable', 'Unstable', 'Broken on Main'], PR = ['Core', 'In Review', 'Not PRing', ''];
const CUSTOM = 'Custom';  // the .apworlds shared with everyone, and the ones you added yourself
const prName = (p) => p || 'None listed';
/** A shared game keeps the PR status the sheet has for it, if it has one. */
const prOf = (g) => g.p || (g.sh ? CUSTOM : '');
const TONE = { Stable: 'good', Unstable: 'warn', 'Broken on Main': 'bad' };
const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
const initials = (s) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => (/^\d+$/.test(w) ? w : w[0])).join('').toLowerCase();

const versionsFor = (g) => [...(g.core ? [['core', `Built in${g.core.version ? ` (${g.core.version})` : ''}`]] : []), ...(g.v ?? []).map((v, i) => [v, i === (g.best ?? 0) && !(g.sh && g.v.length === 1) ? `${v} (newest)` : v])];
const pickedFor = (g) => state.games.ver[g.n] ?? (g.core ? 'core' : g.v?.[g.best ?? 0]);
const timesAdded = (g) => playerList(state.doc).filter((p) => entryOf(p) === g).length;

function Version({ g }) {
  const list = versionsFor(g);
  if (list.length > 1) return html`<select aria-label=${`${g.n} version`} value=${pickedFor(g)} onChange=${(e) => setGames({ ver: { ...state.games.ver, [g.n]: e.target.value } })}>${list.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select>`;
  return html`<span class="dim one">${list.length ? list[0][1] : 'Download by hand'}</span>`;
}
const Add = ({ g }) => { const n = timesAdded(g); return html`<button class="add" onClick=${() => addGame(g, pickedFor(g))}>${n ? 'Add another' : 'Add'}</button>`; };
const Pills = ({ g }) => html`${g.a ? html`<span class="pill">18+</span>` : null}`;

/** One line in the list. Clicking anywhere on it opens the game's page, except on its own version box and button. */
const Row = ({ g }) => html`<tr class="row" data-a=${`game:${g.n}`} onClick=${(e) => { if (!e.target.closest('select,.add')) set({ page: g.n }); }}>
  <th scope="row"><button class="plain">${g.n}</button><${Pills} g=${g} />${g.t && html`<small class="clip">${g.t}</small>`}</th>
  <td class=${TONE[g.s] ?? ''}>${g.s}</td><td>${prName(prOf(g))}</td><td><${Version} g=${g} /></td><td><${Add} g=${g} /></td></tr>`;

/** With every game shown there are hundreds of rows, and a live room redraws often. A row only follows when it has changed itself. */
const GameRow = memo(Row);

/** One game's own page: cover, notes, versions and every link the sheet has. */
export function GamePage() {
  const g = state.page && catalog.games.find((x) => x.n === state.page), box = useRef();
  useEffect(() => {
    if (!g) return undefined;
    const back = document.activeElement, key = (e) => { if (e.key === 'Escape') set({ page: null }); };
    box.current?.focus(); addEventListener('keydown', key);
    return () => { removeEventListener('keydown', key); back?.focus?.(); };
  }, [state.page]);
  if (!g) return null;
  const auto = versionsFor(g).length > 0, mine = playerList(state.doc).find((p) => entryOf(p) === g);
  return html`<div class="veil" onPointerDown=${(e) => { if (e.target === e.currentTarget) set({ page: null }); }}><div class="gamepage pane" role="dialog" aria-modal="true" aria-label=${g.n} tabindex="-1" ref=${box}>
    <button class="x" aria-label="Close" onClick=${() => set({ page: null })}>×</button><${Cover} g=${g} />
    <div class="about1"><h2>${g.n}<${Pills} g=${g} /></h2><p class="meta"><span class=${TONE[g.s] ?? ''}>${g.s}</span><span>PR status: ${prOf(g) || 'none listed'}</span>${g.ai && html`<span>AI use: ${g.ai}</span>`}</p>
      ${g.t && html`<p class="note1">${g.t}</p>`}
      ${auto ? html`<div class="line"><${Version} g=${g} /><button class="main" onClick=${() => { addGame(g, pickedFor(g)); set({ page: null }); }}>${mine ? 'Add another' : 'Add to multiworld'}</button></div>`
        : html`<${ByHand} g=${g} onFile=${(f) => { set({ page: null }); if (mine) { select(mine.id); replaceApworld(f, mine.id); } else takeFiles([f]); }} /><div class="line"><button class="second" onClick=${() => { addGame(g); set({ page: null }); }}>Add it now, get the file later</button></div>`}
      <${GameLinks} g=${g} /></div></div></div>`;
}

export function Games() {
  const s = state.games, file = useRef(), bar = useRef();
  // The column names stop right under the filters, which take one line or several depending on the window.
  useEffect(() => {
    if (!bar.current) return undefined;
    const fit = new ResizeObserver(() => { if (bar.current) bar.current.parentNode.style.setProperty('--bar', `${bar.current.offsetHeight}px`); });
    fit.observe(bar.current);
    return () => fit.disconnect();
  }, [catalog.ready]);
  if (!catalog.ready) return html`<main class="pane blank">${catalog.error ? html`<h1>The game list didn't load</h1><p>${catalog.error}</p><button class="main" onClick=${() => location.reload()}>Try again</button>` : html`<p class="note"><span class="spin"></span>Loading the game list…</p>`}</main>`;
  const term = norm(s.q), short = s.q.trim().toLowerCase();
  const pool = catalog.games.filter((g) => (s.adult || !g.a) && (!term || norm(g.n).includes(term) || norm(g.game ?? '').includes(term) || (short.length > 1 && initials(g.n).startsWith(short))));
  const mine = customList().filter((c) => !term || norm(c.game).includes(term));
  const hasPr = (g, x) => (x === CUSTOM ? !!g.sh : prOf(g) === x);
  const count = (v) => pool.filter((g) => g.s === v).length, countPr = (x) => pool.filter((g) => hasPr(g, x)).length + (x === CUSTOM ? mine.length : 0);
  const shown = pool.filter((g) => (!s.s.length || s.s.includes(g.s)) && (!s.p.length || s.p.some((x) => hasPr(g, x))));
  const flip = (k, v) => setGames({ [k]: s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v], lim: {} });
  const buckets = new Map();
  // What the owner of this site picked for everyone comes second, whatever the list is grouped by: after Stable (or Core) and before Unstable.
  const orderS = (x) => (STABILITY.indexOf(x) + 9) % 9, orderP = (x) => PR.indexOf(x);
  for (const g of shown) {
    const key = g.sh ? '0~' : s.by === 0 ? `${orderS(g.s)}` : s.by === 1 ? `${orderP(g.p)}` : `${orderS(g.s)}${orderP(g.p)}`;
    if (!buckets.has(key)) buckets.set(key, { key, t: g.sh ? 'Shared with everyone' : s.by === 0 ? g.s : s.by === 1 ? prName(g.p) : `${g.s}, ${g.p || 'none listed'}`, rows: [] });
    buckets.get(key).rows.push(g);
  }
  const sections = [...buckets.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  const chip = (on, label, go) => html`<button class="chip" aria-pressed=${on} onClick=${go}>${label}</button>`;
  const step = sections.length === 1 ? 40 : s.by === 2 ? 6 : 10, jump = 50;
  const added = new Map();
  for (const p of playerList(state.doc)) { const g = entryOf(p); added.set(g, (added.get(g) ?? 0) + 1); }
  return html`<main class="pane games">
    <div class="filters" ref=${bar}><div class="titles"><h1>Games</h1><span class="dim">${shown.length} shown, from the <a href="https://docs.google.com/spreadsheets/d/1iuzDTOAvdoNe8Ne8i461qGNucg5OuEoF-Ikqs8aUQZw/edit?gid=58422002" target="_blank" rel="noreferrer" onClick=${openLink}>Archipelago Games Sheet</a></span>
      <label class="check"><input type="checkbox" checked=${s.adult} onChange=${(e) => setGames({ adult: e.target.checked })} />Show 18+</label>
      <input type="search" aria-label="Search games" placeholder="Search games" value=${s.q} onInput=${(e) => setGames({ q: e.target.value, lim: {} })} />
      <button class="second" onClick=${() => file.current.click()}>Add custom .apworld</button>
      <input ref=${file} type="file" multiple accept=".apworld" class="vh" tabindex="-1" aria-label="Add custom .apworld" onChange=${(e) => { const f = [...e.target.files]; e.target.value = ''; takeFiles(f); }} /></div>
      <div class="chips"><div role="group" aria-label="Stability"><span class="dim">Stability</span>${STABILITY.map((x) => chip(s.s.includes(x), `${x} ${count(x)}`, () => flip('s', x)))}</div>
        <div role="group" aria-label="PR status"><span class="dim">PR status</span>${[...PR, CUSTOM].map((x) => chip(s.p.includes(x), `${prName(x)} ${countPr(x)}`, () => flip('p', x)))}</div>
        <div role="group" aria-label="Group by"><span class="dim">Group by</span>${['Stability', 'PR status', 'Both'].map((x, i) => chip(s.by === i, x, () => setGames({ by: i, lim: {} })))}</div></div></div>
    ${mine.length > 0 && html`<section><h2>Your .apworlds</h2><div class="scroll"><table class="own1"><tbody>${mine.map((c) => html`<tr><th scope="row">${c.game}<small>${c.file}</small></th><td>${c.version ?? ''}</td><td><button class="add" onClick=${() => useCustom(c)}>Add</button></td></tr>`)}</tbody></table></div></section>`}
    ${!shown.length && !(mine.length && s.p.includes(CUSTOM)) && html`<p class="note">No games match. Clear a filter, or add the .apworld yourself.</p>`}
    ${sections.map((b) => { const lim = s.lim[b.key] ?? step, rest = b.rows.length - lim, rows = b.rows.slice(0, lim); return html`<section key=${b.key}><h2>${b.t} <span class="dim">${b.rows.length} ${b.rows.length === 1 ? 'game' : 'games'}</span></h2>
      <div class="scroll"><table><thead><tr><th scope="col">Game</th><th scope="col">Stability</th><th scope="col">PR status</th><th scope="col">Version</th><th scope="col"><span class="vh">Add</span></th></tr></thead><tbody>${rows.map((g) => html`<${GameRow} key=${g.n} g=${g} ver=${pickedFor(g)} added=${added.get(g) ?? 0} />`)}</tbody></table></div>
      ${rest > 0 && html`<div class="line showmore"><button class="second" onClick=${() => setGames({ lim: { ...s.lim, [b.key]: Infinity } })}>Show all ${b.rows.length}</button>
        ${rest > jump && html`<button class="link" onClick=${() => setGames({ lim: { ...s.lim, [b.key]: lim + jump } })}>Show ${jump} more</button>`}</div>`}</section>`; })}
  </main>`;
}
