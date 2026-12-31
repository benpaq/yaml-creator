// The options screen: one row for each option, with the right control for its kind.
import { html, useState, useEffect, useRef, memo } from './lib.js';
import { state, set, change, setOption, pickVersion, valueLabel, mayEdit, takeFiles, replaceApworld, room, useCustom, customList, undo, select } from './store.js';
import { playerList } from './doc.js';
import { PlayerCover, GameLinks, ByHand } from './cover.js';
import { defsFor, namesFor, findGame, entryOf, sourcesOf, retryDefs, newerThan } from './catalog.js';
import { isWeighted, isRandom, same, checkOptions, writeYaml } from './yamlio.js';
import { openLink } from './host.js';
import { stringify, parse } from 'yaml';

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const title = (s) => String(s).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Many descriptions explain each choice on its own line. Pull those out, to show the one that's picked. */
const split = new WeakMap();
function docParts(o) {
  let parts = split.get(o);
  if (parts) return parts;
  const intro = [], each = {};
  let current = null;
  for (const line of (o.doc ?? '').split('\n')) {
    const m = line.trim().match(/^[-*•]?\s*(.{1,48}?)\s*(?::|=| - | – | — )\s*(.+)$/);
    const hit = m && o.choices?.find((c) => norm(c[1]) === norm(m[1]) || norm(c[0]) === norm(m[1]));
    if (hit) { current = hit[0]; each[current] = m[2]; } else if (current && line.trim() && /^\s/.test(line)) each[current] += ` ${line.trim()}`; else { current = null; intro.push(line); }
  }
  parts = { intro: intro.join('\n').replace(/\n{3,}/g, '\n\n').trim(), each };
  split.set(o, parts);
  return parts;
}

function Doc({ text }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > 210 || text.split('\n').length > 3;
  const cut = open || !long ? text : `${text.replace(/\s*\n\s*/g, ' ').slice(0, 200).replace(/\s\S*$/, '')}…`;
  return html`<p class="doc">${cut}${long && html` <button class="link" onClick=${() => setOpen(!open)}>${open ? 'Less' : 'More'}</button>`}</p>`;
}

/** A search box that offers matches from a long list. */
function Picker({ label, list, onPick, free, placeholder = 'Search and add…' }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [i, setI] = useState(0);
  const term = norm(q), hits = [];
  if (open) for (const x of list) { if (!term || norm(x.label).includes(term)) hits.push(x); if (hits.length >= 60) break; }
  if (term) hits.sort((a, b) => norm(b.label).startsWith(term) - norm(a.label).startsWith(term));
  const pick = (x) => { onPick(x.value); setQ(''); setI(0); };
  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, hits.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(i - 1, 0)); } else if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'Enter') { e.preventDefault(); if (hits[i]) pick(hits[i]); else if (free && q.trim()) pick({ value: q.trim() }); }
  };
  return html`<div class="picker" onFocusOut=${(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
    <input type="text" role="combobox" aria-expanded=${open} aria-label=${label} placeholder=${placeholder} value=${q} onFocus=${() => setOpen(true)} onInput=${(e) => { setQ(e.target.value); setOpen(true); setI(0); }} onKeyDown=${key} />
    ${open && (hits.length || (free && q.trim())) ? html`<div class="menu" role="listbox">
      ${hits.map((x, n) => html`<button role="option" aria-selected=${n === i} class=${n === i ? 'on' : ''} onClick=${() => pick(x)}>${x.label}</button>`)}
      ${!hits.length && html`<button class="on" onClick=${() => pick({ value: q.trim() })}>Add “${q.trim()}”</button>`}
    </div>` : null}
  </div>`;
}

function Choices({ items, value, onPick, label, disabled }) {
  if (items.length <= 5 && items.reduce((n, x) => n + String(x[1]).length, 0) < 75) {
    return html`<div class="segs" role="group" aria-label=${label}>${items.map(([v, l]) => html`<button class="seg" aria-pressed=${v === value} disabled=${disabled} onClick=${() => onPick(v)}>${l}</button>`)}</div>`;
  }
  const at = items.findIndex((x) => x[0] === value);
  return html`<select aria-label=${label} disabled=${disabled} value=${String(at)} onChange=${(e) => onPick(items[+e.target.value][0])}>
    ${at < 0 && html`<option value="-1">${String(value)}</option>`}${items.map(([, l], i) => html`<option value=${String(i)}>${l}</option>`)}</select>`;
}

function NumberBox({ value, min, max, onPick, label, disabled }) {
  const [text, setText] = useState(String(value)), typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(String(value)); }, [value]);
  return html`<input class="num" type="number" aria-label=${label} disabled=${disabled} min=${min} max=${max} value=${text}
    onFocus=${() => { typing.current = true; }} onBlur=${() => { typing.current = false; setText(String(value)); }}
    onInput=${(e) => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && Number.isInteger(n) && n >= min && n <= max) onPick(n); }} />`;
}

const RANDOMS = [['random', 'Random'], ['random-low', 'Random, leaning low'], ['random-middle', 'Random, near the middle'], ['random-high', 'Random, leaning high']];
const randomLabel = (v) => RANDOMS.find((r) => r[0] === v)?.[1] ?? v.replace(/^random-range-(low-|middle-|high-)?(-?\d+)-(-?\d+)$/, (_, lean, a, b) => `Random from ${a} to ${b}${lean ? `, leaning ${lean.slice(0, -1)}` : ''}`);

function RangeRandom({ o, value, pick, disabled }) {
  const m = value.match(/^random-range-(?:(low|middle|high)-)?(-?\d+)-(-?\d+)$/);
  const lean = m ? m[1] ?? '' : value.replace(/^random-?/, ''), lo = m ? +m[2] : o.min, hi = m ? +m[3] : o.max;
  const go = (l, a, b) => pick(a === o.min && b === o.max ? `random${l ? `-${l}` : ''}` : `random-range-${l ? `${l}-` : ''}${Math.min(a, b)}-${Math.max(a, b)}`);
  return html`<div class="line"><span>Between</span><${NumberBox} label=${`${o.name} lowest`} disabled=${disabled} value=${lo} min=${o.min} max=${o.max} onPick=${(n) => go(lean, n, hi)} />
    <span>and</span><${NumberBox} label=${`${o.name} highest`} disabled=${disabled} value=${hi} min=${o.min} max=${o.max} onPick=${(n) => go(lean, lo, n)} />
    <${Choices} label="Which way it leans" disabled=${disabled} items=${[['', 'Any'], ['low', 'Low'], ['middle', 'Middle'], ['high', 'High']]} value=${lean} onPick=${(l) => go(l, lo, hi)} /></div>`;
}

function Weights({ o, value, save, disabled }) {
  const items = o.kind === 'toggle' ? [[true, 'On'], [false, 'Off']] : o.choices ?? [];
  const label = (v) => (isRandom(v) ? randomLabel(v) : items.find((x) => x[0] === v)?.[1] ?? o.special?.find((s) => s[1] === v)?.[0].replace(/^\w/, (c) => c.toUpperCase()).concat(` (${v})`) ?? String(v));
  const all = items.length && items.length <= 10;
  const rows = all ? [...items.map(([v]) => [v, value.$w.find((r) => r[0] === v)?.[1] ?? 0]), ...value.$w.filter((r) => !items.some((x) => x[0] === r[0]))] : value.$w;
  const total = rows.reduce((n, r) => n + r[1], 0);
  const put = (v, w) => { const next = rows.map((r) => (r[0] === v ? [v, w] : r)); save({ $w: next }); };
  const left = [...(all ? [] : items.map(([v, l]) => ({ value: v, label: l }))), ...(o.special ?? []).map(([k, v]) => ({ value: v, label: `${title(k)} (${v})` })), ...(o.kind === 'range' ? RANDOMS : [RANDOMS[0]]).map(([v, l]) => ({ value: v, label: l }))].filter((x) => !rows.some((r) => r[0] === x.value));
  const addValue = (raw) => {
    let v = raw;
    if (o.kind === 'range' && typeof raw === 'string' && !isRandom(raw)) { v = Number(raw); if (!Number.isInteger(v) || v < o.min || v > o.max) return; }
    if (!rows.some((r) => r[0] === v)) save({ $w: [...rows, [v, 25]] });
  };
  return html`<div class="weights">
    ${rows.map(([v, w]) => html`<div class="weight"><span class=${isRandom(v) ? 'rnd' : ''}>${label(v)}</span>
      <input type="range" min="0" max="100" value=${Math.min(w, 100)} disabled=${disabled} aria-label=${`Chance of ${label(v)}`} onInput=${(e) => put(v, +e.target.value)} />
      <b class=${w ? '' : 'off'}>${total ? `${Math.round((w / total) * 100)}%` : '0%'}</b>
      ${!all || !items.some((x) => x[0] === v) ? html`<button class="x" aria-label=${`Remove ${label(v)}`} disabled=${disabled} onClick=${() => save({ $w: rows.filter((r) => r[0] !== v) })}>×</button>` : html`<i></i>`}</div>`)}
    ${!disabled && html`<${Picker} label=${`Add a possible value to ${o.name}`} list=${left} free=${o.kind === 'range' || o.kind === 'text_choice'} placeholder=${o.kind === 'range' ? `Add a value, ${o.min} to ${o.max}…` : 'Add another possibility…'} onPick=${addValue} />`}
  </div>`;
}

function KeyList({ o, entry, value, save, disabled }) {
  const names = o.names ? namesFor(entry) : null;
  const counter = o.kind === 'counter', cur = counter ? value ?? {} : Array.isArray(value) ? value : [];
  const picked = counter ? Object.keys(cur) : cur.map(String);
  let pool = o.keys ?? [];
  if (o.names && names) pool = [...pool, ...(o.groups ? names[o.names === 'items' ? 'item_groups' : 'location_groups'] : []), ...names[o.names]];
  const small = !counter && o.kind === 'set' && pool.length > 0 && pool.length <= 16;
  const add = (k) => { if (counter) save({ ...cur, [k]: Math.max(1, o.cmin ?? 1) }); else if (o.kind === 'list' || !picked.includes(k)) save(o.kind === 'set' ? [...cur, k].sort() : [...cur, k]); };
  const drop = (k, i) => { if (counter) { const next = { ...cur }; delete next[k]; save(next); } else save(cur.filter((_, n) => n !== i)); };
  const groups = new Set(o.groups && names ? names[o.names === 'items' ? 'item_groups' : 'location_groups'] : []);
  if (small) {
    const has = new Set(picked.map((k) => k.toLowerCase()));
    return html`<div class="segs" role="group" aria-label=${o.name}>${pool.map((k) => html`<button class="chip" aria-pressed=${has.has(k.toLowerCase())} disabled=${disabled} onClick=${() => save(has.has(k.toLowerCase()) ? cur.filter((x) => x.toLowerCase() !== k.toLowerCase()) : [...cur, k].sort())}>${k.replace(/_/g, ' ')}</button>`)}
      ${pool.length > 3 && !disabled && html`<button class="link" onClick=${() => save(cur.length ? [] : [...pool])}>${cur.length ? 'None' : 'All'}</button>`}</div>`;
  }
  const set0 = new Set(picked);
  return html`<div class="keys">
    ${picked.length > 0 && html`<div class="segs">${picked.map((k, i) => (counter
      ? html`<span class="count"><${NumberBox} label=${`How many ${k}`} disabled=${disabled} value=${Number(cur[k]) || 0} min=${o.cmin ?? 0} max=${o.cmax ?? 99999} onPick=${(n) => save({ ...cur, [k]: n })} />${k.replace(/_/g, ' ')}<button class="x" aria-label=${`Remove ${k}`} disabled=${disabled} onClick=${() => drop(k)}>×</button></span>`
      : html`<span class="count">${typeof cur[i] === 'object' ? JSON.stringify(cur[i]) : k.replace(/_/g, ' ')}<button class="x" aria-label=${`Remove ${k}`} disabled=${disabled} onClick=${() => drop(k, i)}>×</button></span>`))}</div>`}
    ${!disabled && html`<${Picker} label=${`Add to ${o.name}`} free=${!pool.length} placeholder=${o.names && !names ? 'Loading names…' : pool.length ? `Search ${pool.length.toLocaleString()} to add…` : 'Type and press Enter…'}
      list=${pool.filter((k) => o.kind === 'list' || !set0.has(k)).map((k) => ({ value: k, label: groups.has(k) ? `${k} (whole group)` : k.replace(/_/g, ' ') }))} onPick=${add} />`}
  </div>`;
}

function RawYaml({ o, value, save, disabled }) {
  const show = (v) => (v === undefined || (typeof v === 'object' && v !== null && !Object.keys(v).length) ? '' : typeof v === 'string' ? v : stringify(v, { lineWidth: 0 }));
  const [text, setText] = useState(show(value)), [bad, setBad] = useState(null), typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(show(value)); }, [value]);
  const input = (t) => {
    setText(t);
    try { const v = t.trim() ? parse(t) : o.default; if (v !== null && typeof v !== 'object' && o.kind !== 'unknown') throw new Error('This needs a list or “name: value” lines.'); setBad(null); save(v); } catch (e) { setBad(e.message.split('\n')[0]); }
  };
  return html`<div class="raw"><textarea rows=${Math.min(14, Math.max(3, text.split('\n').length + 1))} spellcheck="false" aria-label=${`${o.name}, as YAML`} disabled=${disabled} value=${text} placeholder="Written as YAML" onFocus=${() => { typing.current = true; }} onBlur=${() => { typing.current = false; }} onInput=${(e) => input(e.target.value)}></textarea>
    ${bad && html`<p class="bad">Not saved yet: ${bad}</p>`}</div>`;
}

const Row = memo(({ p, o, value, changed, entry, mark, group, disabled, problem }) => {
  const save = (v) => setOption(p, o, v);
  const parts = docParts(o), weighted = isWeighted(value), rnd = !weighted && isRandom(value) && o.kind !== 'text';
  const simple = ['toggle', 'choice', 'text_choice', 'range'].includes(o.kind);
  const items = o.kind === 'toggle' ? [[false, 'Off'], [true, 'On']] : o.choices ?? [];
  const plain = () => (isRandom(o.default) ? (o.kind === 'range' ? o.min : items[0][0]) : o.default);
  const spread = () => {
    if (o.kind === 'range') { const start = rnd ? plain() : value; return { $w: [[start, 50], ...(start === o.max ? [] : [[o.max, 50]])] }; }
    const now = rnd ? null : value;
    return { $w: items.length <= 10 ? items.map(([v]) => [v, now === null || v === now ? 50 : 0]) : [[now ?? plain(), 50], ['random', 50]] };
  };
  const modes = simple && !o.fixed && [['One value', !weighted && !rnd, () => save(weighted ? [...value.$w].sort((a, b) => b[1] - a[1]).find((r) => !isRandom(r[0]))?.[0] ?? plain() : plain())], ['Weighted', weighted, () => save(spread())], ['Random', rnd, () => save('random')]];
  const known = items.some((x) => x[0] === value);
  return html`<section class=${`opt${mark ? ' marked' : ''}`} data-a=${`opt:${o.id}`} aria-label=${o.name} style=${mark ? `--who:${mark.c}` : ''}>
    <div class="top"><h3>${o.name}</h3>${group && html`<span class="dim">${group}</span>`}${mark && html`<span class="tag">${mark.n} changed this</span>`}
      <span class="gap"></span>${changed && !disabled && html`<button class="link" onClick=${() => change([{ t: 'opt', p, o: o.id }])}>Reset</button>`}
      ${modes && html`<span class="modes" role="group" aria-label=${`How ${o.name} is picked`}>${modes.map(([l, on, go]) => html`<button aria-pressed=${on} disabled=${disabled} onClick=${on ? undefined : go}>${l}</button>`)}</span>`}</div>
    <${Doc} text=${parts.intro} />
    ${problem && html`<p class="bad">${problem.text}</p>`}
    ${weighted ? html`<${Weights} o=${o} value=${value} save=${save} disabled=${disabled} />`
    : rnd ? (o.kind === 'range' ? html`<${RangeRandom} o=${o} value=${value} pick=${save} disabled=${disabled} />` : html`<p class="rnd">Archipelago picks this when the multiworld is generated. Every choice has the same chance.</p>`)
    : o.kind === 'range' ? html`<div class="line"><input type="range" aria-label=${o.name} min=${o.min} max=${o.max} value=${value} disabled=${disabled} onInput=${(e) => save(+e.target.value)} />
        <${NumberBox} label=${`${o.name}, as a number`} disabled=${disabled} value=${value} min=${Math.min(o.min, ...(o.special ?? []).map((s) => s[1]))} max=${Math.max(o.max, ...(o.special ?? []).map((s) => s[1]))} onPick=${save} />
        ${(o.special ?? []).slice(0, 8).map(([k, v]) => html`<button class="seg small" aria-pressed=${v === value} disabled=${disabled} onClick=${() => save(v)}>${title(k)}</button>`)}</div>`
    : simple ? html`<div class="line"><${Choices} label=${o.name} items=${items} value=${value} disabled=${disabled} onPick=${save} />
        ${o.kind === 'text_choice' && html`<input type="text" class="own" aria-label=${`${o.name}, your own value`} placeholder="Or type your own…" disabled=${disabled} value=${known ? '' : value} onChange=${(e) => e.target.value.trim() && save(e.target.value.trim())} />`}</div>`
    : ['set', 'list', 'counter'].includes(o.kind) && !(Array.isArray(value) && value.some((x) => typeof x === 'object')) ? html`<${KeyList} o=${o} entry=${entry} value=${value} save=${save} disabled=${disabled} />`
    : o.kind === 'text' ? html`<input type="text" class="wide" aria-label=${o.name} disabled=${disabled} value=${value ?? ''} onInput=${(e) => save(e.target.value)} />`
    : html`<${RawYaml} o=${o} value=${value} save=${save} disabled=${disabled} />`}
    ${!weighted && !rnd && parts.each[value] && html`<p class="hint">${parts.each[value]}</p>`}
  </section>`;
}, (a, b) => a.p === b.p && a.o === b.o && a.changed === b.changed && a.mark === b.mark && a.disabled === b.disabled && a.group === b.group && a.problem?.text === b.problem?.text && same(a.value, b.value) && (!a.o.names || a.names === b.names));

const KNOWN = /^(#|\s*#)/;
export function YamlView({ text, marks }) {
  return html`<pre class="yaml">${text.split('\n').map((line) => {
    if (KNOWN.test(line)) return html`<span class="c">${`${line}\n`}</span>`;
    const m = line.match(/^(\s*(?:- )?)("[^"]*"|'[^']*'|[^:#"'[{][^:]*|\[[^\]]*\])(:)(\s.*)?$/);
    if (!m) return html`<span>${`${line}\n`}</span>`;
    const id = m[1].length === 2 ? m[2].replace(/^["']|["']$/g, '') : null, mark = id && marks?.[id];
    return html`<span class=${mark ? 'm' : ''} style=${mark ? `--who:${mark.c}` : ''}><span class="k">${m[1]}${m[2]}${m[3]}</span><span class=${/^\s"?random/.test(m[4] ?? '') ? 'r' : m[1].length > 2 ? 'w' : ''}>${m[4] ?? ''}</span>${'\n'}</span>`;
  })}</pre>`;
}

export function yamlOf(player, all) {
  const entry = defsFor(player, state.doc);
  return writeYaml(player, entry.defs, { ap: state.apVersion, version: entry.version ?? undefined, all });
}

function VersionPicker({ player, disabled }) {
  const entry = findGame(player.game), src = player.src ?? {};
  const file = useRef();
  const list = [];
  if (entry?.core?.game === player.game) list.push(['core', `Built in${entry.core.version ? ` (${entry.core.version})` : ''}`]);
  for (const g of sourcesOf(player)) g.v.forEach((v, i) => list.push([`${g.id}|${v}`, g.sh ? (v.startsWith('Shared') ? v : `${v} (shared)`) : i === (g.best ?? 0) ? `${v} (newest)` : v]));
  const custom = customList().find((c) => c.game === player.game);
  const now = src.type === 'core' ? 'core' : src.type === 'index' ? `${src.id}|${src.v}` : src.type === 'custom' ? '*custom' : '';
  if (src.type === 'custom' || custom) list.push(['*custom', `${(src.type === 'custom' ? src.version : custom.version) || 'Your file'} (your file)`]);
  if (now && !list.some((x) => x[0] === now)) list.push([now, src.v ?? now]);
  return html`<label class="field">.apworld version<select value=${now} disabled=${disabled} onChange=${(e) => {
    const v = e.target.value;
    if (v === '*file') { e.target.value = now; file.current.click(); } else if (v === '*custom') useCustom(custom, player.id); else if (v === 'core') pickVersion(player.id, v); else if (v) pickVersion(player.id, v.slice(v.indexOf('|') + 1), v.slice(0, v.indexOf('|')));
  }}>${!now && html`<option value="">Pick a version</option>`}${list.map(([v, l]) => html`<option value=${v}>${l}</option>`)}<option value="*file">Use my own .apworld…</option></select>
    <input ref=${file} type="file" accept=".apworld" class="vh" tabindex="-1" aria-hidden="true" onChange=${(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) replaceApworld(f, player.id); }} /></label>`;
}

function Slots() {
  const list = playerList(state.doc), here = state.room.people;
  const file = useRef();
  return html`<aside class="slots pane"><h2>${list.length} ${list.length === 1 ? 'player' : 'players'}</h2>
    ${list.map((p) => { const n = Object.keys(p.opts).length, newer = newerThan(p); return html`<button class="slot" key=${p.id} data-a=${`slot:${p.id}`} aria-current=${p.id === state.sel} onClick=${() => select(p.id)}>
      <span><b>${p.game}</b><small>${p.name || 'No name'}, ${p.src?.type === 'page' ? 'needs its .apworld' : n ? `${n} changed` : 'all default'}</small>${p.done && html`<small class="good">Done</small>`}${newer && html`<small class="warn">${newer} is out</small>`}</span>
      ${here.filter((w) => w.at?.v === 'options' && w.at.p === p.id).map((w) => html`<i title=${`${w.n} is here`} style=${`background:${w.c}`}></i>`)}</button>`; })}
    <button class="dashed" onClick=${() => set({ view: 'games' })}>Add a game</button>
    <button class="link center" onClick=${() => file.current.click()}>Open a YAML</button>
    <input ref=${file} type="file" multiple accept=".yaml,.yml" class="vh" tabindex="-1" aria-label="Open a YAML" onChange=${(e) => { const f = [...e.target.files]; e.target.value = ''; takeFiles(f); }} />
  </aside>`;
}

export function Feed() {
  return html`<div class="feed"><div class="head"><h2>${state.room.state === 'off' ? 'Your changes' : 'Live changes'}</h2>${state.undo.length > 0 && html`<button class="link" title="Ctrl+Z" onClick=${undo}>Undo</button>`}</div>
    <ol class="pane" aria-live="polite">${state.feed.length ? state.feed.map((f) => html`<li><i style=${`background:${f.c}`}></i><span>${f.p && state.doc.players[f.p] ? html`<button class="plain" onClick=${() => { select(f.p); set({ q: '', group: null }); jump(f.o, f.p); }}><b>${f.who}</b> ${f.what}</button>` : html`<b>${f.who}</b> ${f.what}`}${f.game && html`<small>${f.game}</small>`}</span></li>`)
      : html`<li class="dim">Changes show up here as they’re made.</li>`}</ol></div>`;
}
function jump(id, p) {
  const defs = defsFor(state.doc.players[p], state.doc).defs, group = defs?.groups.find((g) => g.options.some((o) => o.id === id));
  if (!group) return;
  set({ group: group.name });
  setTimeout(() => document.querySelector(`[data-a="${CSS.escape(`opt:${id}`)}"]`)?.scrollIntoView({ block: 'center' }), 50);
}

export function Options() {
  const player = state.sel && { id: state.sel, ...state.doc.players[state.sel] };
  const [all, setAll] = useState(false);
  if (!player?.game) return html`<div class="cols"><main class="pane blank"><h1>No games yet</h1><p>Add a game from the list, or open a YAML you already have.</p><div class="line"><button class="main" onClick=${() => set({ view: 'games' })}>Pick a game</button></div></main></div>`;
  const entry = defsFor(player, state.doc), defs = entry.defs, locked = !mayEdit(player);
  const groups = defs ? defs.groups.map((g) => ({ name: g.name, options: g.options.filter((o) => (o.vis ?? 15) & 6 || o.id in player.opts) })).filter((g) => g.options.length) : [];
  const group = groups.find((g) => g.name === state.group) ?? groups[0];
  const term = norm(state.q), wide = !!term || state.onlyChanged, total = groups.reduce((n, g) => n + g.options.length, 0);
  const rows = [];
  for (const g of wide ? groups : group ? [group] : []) for (const o of g.options) {
    if (state.onlyChanged && !(o.id in player.opts)) continue;
    if (term && !norm(`${o.name} ${o.id}`).includes(term) && !norm(o.doc ?? '').includes(term)) continue;
    rows.push([g.name, o]);
  }
  if (term) rows.sort((a, b) => norm(b[1].name).includes(term) - norm(a[1].name).includes(term));
  const problems = defs ? checkOptions(player, defs) : [], unknown = problems.filter((x) => x.unknown);
  const presets = defs ? Object.keys(defs.presets ?? {}) : [], marks = {};
  for (const [k, m] of Object.entries(state.marks)) if (k.startsWith(`${player.id}/`)) marks[k.slice(player.id.length + 1)] = m;
  const elsewhere = (g) => state.room.people.filter((w) => w.at?.p === player.id && w.at.g === g.name);
  return html`<div class="cols"><${Slots} />
    <main class="pane editor" key=${player.id}>
      <div class="titles"><${PlayerCover} p=${player} size="mid" /><h1>${player.game}</h1>
        <label class="field">Player name<input type="text" data-a="name" maxlength="64" disabled=${locked} value=${player.name} onInput=${(e) => change([{ t: 'set', p: player.id, k: 'name', v: e.target.value }])} /></label>
        <${VersionPicker} player=${player} disabled=${locked} />
        ${presets.length > 0 && html`<label class="field">Start from<select value="" disabled=${locked} onChange=${(e) => {
          const name = e.target.value; e.target.value = '';
          if (!name) return;
          const v = {}; if (name !== '*') for (const g of defs.groups) for (const o of g.options) if (o.id in defs.presets[name] && !same(defs.presets[name][o.id], o.default)) v[o.id] = defs.presets[name][o.id];
          change([{ t: 'opts', p: player.id, v }]);
        }}><option value="">Preset…</option>${presets.map((x) => html`<option value=${x}>${x}</option>`)}<option value="*">All defaults</option></select></label>`}</div>
      <div class="line under"><${GameLinks} g=${entryOf(player)} /><span class="gap"></span>
        ${!locked && html`<button class=${player.done ? 'second isdone' : 'second'} aria-pressed=${!!player.done} title="Tell everybody this game is finished" onClick=${() => change([{ t: 'set', p: player.id, k: 'done', v: !player.done }])}>${player.done ? 'Done' : 'Mark done'}</button>`}
        ${!locked && html`<button class="link bad" onClick=${() => change([{ t: 'del', p: player.id }])}>Remove</button>`}</div>
      ${defs && html`<div class="line search"><input type="search" aria-label="Search options" placeholder=${`Search ${total} options and their descriptions`} value=${state.q} onInput=${(e) => set({ q: e.target.value })} />
        <label class="check"><input type="checkbox" checked=${state.onlyChanged} onChange=${(e) => set({ onlyChanged: e.target.checked })} />Only what's changed</label></div>`}
      ${!wide && groups.length > 1 && html`<div class="tabs" role="group" aria-label="Option groups">${groups.map((g) => { const n = g.options.filter((o) => o.id in player.opts).length; return html`<button data-a=${`tab:${g.name}`} aria-pressed=${g === group} onClick=${() => set({ group: g.name })}>${g.name}${n ? ` · ${n}` : ''}${elsewhere(g).map((w) => html`<i title=${w.n} style=${`background:${w.c}`}></i>`)}</button>`; })}</div>`}
      ${locked && html`<p class="note warn">Only ${player.byName || 'the person who added it'} can change this game. You can still look around.</p>`}
      ${unknown.length > 0 && html`<p class="note warn">${unknown.length === 1 ? 'One option' : `${unknown.length} options`} in this YAML ${unknown.length === 1 ? "isn't" : "aren't"} in this version: ${unknown.slice(0, 4).map((x) => x.id).join(', ')}${unknown.length > 4 ? '…' : ''}. ${unknown.length === 1 ? "It's" : "They're"} kept in the file. ${!locked && html`<button class="link" onClick=${() => change(unknown.map((x) => ({ t: 'opt', p: player.id, o: x.id })))}>Take ${unknown.length === 1 ? 'it' : 'them'} out</button>`}</p>`}
      ${entry.state === 'loading' && html`<p class="note"><span class="spin"></span>${entry.text}</p>`}
      ${entry.byHand && html`<div class="note"><${ByHand} g=${entryOf(player)} disabled=${locked} onFile=${(f) => replaceApworld(f, player.id)} /></div>`}
      ${entry.state === 'error' && !entry.byHand && html`<div class="note"><p>${entry.text}</p><div class="line">${entry.link && html`<a href=${entry.link} target="_blank" rel="noreferrer" onClick=${openLink}>Download the .apworld</a>`}<button class="link" onClick=${() => retryDefs(player)}>Try again</button></div></div>`}
      ${defs && !rows.length && html`<p class="note">${term ? 'No option mentions that. Try a different word.' : "Nothing's changed yet, so this game uses all its defaults."}</p>`}
      <div class="rows">${rows.slice(0, 150).map(([g, o]) => html`<${Row} key=${`${player.id}:${o.id}`} p=${player.id} o=${o} entry=${entry} names=${!!entry.names} value=${o.id in player.opts ? player.opts[o.id] : o.default} changed=${o.id in player.opts} mark=${state.marks[`${player.id}/${o.id}`]} group=${wide ? g : ''} disabled=${locked} problem=${problems.find((x) => x.id === o.id)} />`)}</div>
    </main>
    <aside class="side"><div class="head"><h2>${(player.name || 'Player').replace(/[\\/:*?"<>|]/g, '')}.yaml</h2><button class="link" onClick=${() => setAll(!all)}>${all ? 'Show changes only' : 'Show all'}</button></div>
      <div class="pane code"><${YamlView} text=${yamlOf(player, all)} marks=${marks} /></div><${Feed} /></aside>
  </div>`;
}
