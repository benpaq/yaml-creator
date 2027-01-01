// Checks everything, then saves it: into the Archipelago folder (app) or as a .zip (website and app).
import { html, useState } from './lib.js';
import { state, set, setPref, change, select, notice, pickVersion, nextName, mayEdit } from './store.js';
import { playerList, allDone } from './doc.js';
import { catalog, defsFor, waitForDefs, versionsOf, apworldBytes, sourceLabel, newerThan, findGame, entryOf } from './catalog.js';
import { checkNames, checkOptions, writeYaml } from './yamlio.js';
import { YamlView, yamlOf } from './options.js';
import { host, saveFile, openLink } from './host.js';
import { getFile } from './files.js';
import { generate } from './generate.js';
import { zipSync, strToU8 } from 'fflate';

const safe = (name) => (name || 'Player').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || 'Player';

function problemsOf(p, nameProblems) {
  const entry = defsFor(p, state.doc), all = checkOptions(p, entry.defs), real = all.filter((x) => !x.unknown);
  const n = Object.keys(p.opts).length;
  if (nameProblems[p.id]) return { tone: 'bad', text: nameProblems[p.id], fix: ['Rename', () => change([{ t: 'set', p: p.id, k: 'name', v: nextName() }])] };
  if (real.length) return { tone: 'bad', text: real.length === 1 ? real[0].text : `${real.length} options have values that won't work`, fix: ['Show', () => { select(p.id); set({ onlyChanged: true }); }] };
  if (p.src?.type === 'page') return { tone: 'bad', text: 'Needs its .apworld, downloaded by hand', fix: ['Show me', () => select(p.id)] };
  if (entry.state === 'error') return { tone: 'warn', text: "Its options couldn't be checked" };
  const newer = newerThan(p);
  if (newer) return { tone: 'warn', text: `${newer} is out`, fix: ['Update', () => pickVersion(p.id, newer)] };
  if (all.length) return { tone: 'warn', text: `${all.length} unknown option${all.length > 1 ? 's' : ''} in the file` };
  if (findGame(p.game)?.s === 'Broken on Main' && p.src?.type !== 'core') return { tone: 'warn', text: 'Listed as Broken on Main' };
  return { tone: 'good', text: n ? `Ready, ${n} changed` : 'Ready, all default' };
}

/** The .apworld files this multiworld needs on top of plain Archipelago. */
async function neededFiles(players) {
  const files = new Map();
  for (const p of players) {
    if (p.src?.type === 'index') {
      const release = (await versionsOf(p.src.id)).find((r) => r.v === p.src.v);
      if (!release) continue;
      const base = decodeURIComponent(release.url.split('/').pop()), file = release.file ?? (base.replace(/\.apworld$/i, '').toLowerCase() === p.src.id.toLowerCase() ? base : `${p.src.id}.apworld`);
      const other = files.get(file.toLowerCase());
      if (other && other.release?.sha256 !== release.sha256) other.clash = p.game; else if (!other) files.set(file.toLowerCase(), { file, id: p.src.id, v: p.src.v, release, game: p.game });
    } else if (p.src?.type === 'page') files.set(`page:${p.game}`, { file: `${p.game}'s .apworld`, game: p.game, links: entryOf(p)?.l ?? [] });
    else if (p.src?.type === 'custom') files.set(p.src.file.toLowerCase(), { file: p.src.file, custom: p.src.h, game: p.game, by: p.byName });
  }
  return [...files.values()];
}

async function collect(players, ap = state.apVersion) {
  const yamls = [];
  const used = new Set();
  for (const p of players) {
    const entry = await waitForDefs(p, state.doc);
    let name = safe(p.name), n = 2;
    while (used.has(name.toLowerCase())) name = `${safe(p.name)} (${n++})`;
    used.add(name.toLowerCase());
    yamls.push({ name: `${name}.yaml`, text: writeYaml(p, entry.defs, { ap, version: entry.version ?? undefined }) });
  }
  return state.oneFile && yamls.length > 1 ? [{ name: `${safe(state.doc.name)}.yaml`, text: yamls.map((y) => y.text).join('\n---\n') }] : yamls;
}

const WHAT_NOW = {
  rom: 'Download the zip instead and generate with the Archipelago launcher, which asks for the ROM.',
  native: 'Download the zip instead and generate with the Archipelago launcher.',
  load: 'Download the zip instead and generate with the Archipelago launcher.',
  memory: 'Close some tabs and try again, or download the zip and use the Archipelago launcher.',
  fill: "Archipelago couldn't place every item. Trying again often works. If it doesn't, loosen some options.",
};

/** What came of it: the finished game, or what went wrong and what to do about it. */
function Generated({ made, again }) {
  if (made.error) {
    const { kind, game, text, trace } = made.error;
    return html`<div class="missing" role="alert"><p><b>${game ? `${game} can't be generated here` : "That didn't generate"}</b></p><p>${text}</p>${WHAT_NOW[kind] && html`<p>${WHAT_NOW[kind]}</p>`}
      ${trace && !['rom', 'native'].includes(kind) && html`<button class="link" onClick=${() => navigator.clipboard.writeText(trace).then(() => notice('Copied.'), () => notice("Couldn't copy it.", 'bad'))}>Copy the full error</button>`}</div>`;
  }
  const patches = made.files.filter((f) => !/\.archipelago$|_Spoiler\.txt$/.test(f));
  return html`<div class="missing made" role="status"><p><b>Your multiworld is ready</b></p><p>${made.name} was downloaded. To play, upload it at <a href="https://archipelago.gg/uploads" target="_blank" rel="noreferrer" onClick=${openLink}>archipelago.gg/uploads</a> and create a room.</p>
    ${patches.length > 0 && html`<p>It also holds a file for ${patches.length === 1 ? 'one player' : `${patches.length} players`}. The room page offers it for built-in games. For the others, send it yourself from inside the zip: ${patches.slice(0, 4).join(', ')}${patches.length > 4 ? ' and more' : ''}.</p>`}
    <p class="dim">It includes the spoiler log. Everyone still needs their own game and its mod or .apworld.</p><button class="link" onClick=${again}>Download it again</button></div>`;
}

export function Export() {
  const [making, setMaking] = useState(null), [made, setMade] = useState(null), [route, setRoute] = useState(null);
  const [busy, setBusy] = useState(null), [done, setDone] = useState(null), [missing, setMissing] = useState([]), [clear, setClear] = useState(false), [early, setEarly] = useState(false);
  const players = playerList(state.doc), names = checkNames(players), rows = players.map((p) => [p, problemsOf(p, names)]);
  const bad = rows.filter((r) => r[1].tone === 'bad').length, shown = players.find((p) => p.id === state.sel) ?? players[0];
  if (!players.length) return html`<main class="pane blank"><h1>Nothing to export yet</h1><p>Add a game first.</p><button class="main" onClick=${() => set({ view: 'games' })}>Pick a game</button></main>`;
  const extra = players.filter((p) => ['index', 'custom'].includes(p.src?.type));
  const tree = `Players/\n${(state.oneFile && players.length > 1 ? [safe(state.doc.name)] : players.map((p) => safe(p.name))).map((n) => `  ${n}.yaml`).join('\n')}${state.withFiles && extra.length ? `\ncustom_worlds/\n${[...new Set(extra.map((p) => (p.src.type === 'custom' ? p.src.file : `${p.src.id.replace(/^shared\./, '')}.apworld`)))].map((f) => `  ${f}`).join('\n')}` : ''}`;

  async function run(kind) {
    setDone(null); setMissing([]);
    try {
      setBusy('Writing the YAMLs…');
      const yamls = await collect(players), files = state.withFiles ? await neededFiles(players) : [], lost = [];
      const clash = files.find((f) => f.clash);
      if (clash) { setBusy(null); return notice(`Two players use different versions of ${clash.game}. Archipelago can only load one, so pick the same version for both.`, 'bad'); }
      if (kind === 'folder') {
        const apworlds = [];
        for (const f of files) {
          if (f.links) lost.push(f);
          else if (f.release) apworlds.push({ file: f.file, url: f.release.url, sha256: f.release.sha256 });
          else { const bytes = await getFile(`custom:${f.custom}`); if (bytes) apworlds.push({ file: f.file, b64: toBase64(bytes) }); else lost.push(f); }
        }
        setBusy(apworlds.length ? 'Downloading the .apworlds…' : 'Saving…');
        const result = await host.call('save', { yamls, apworlds, clear });
        setDone(`Saved ${yamls.length} YAML${yamls.length > 1 ? 's' : ''}${result.installed ? ` and ${result.installed} .apworld${result.installed > 1 ? 's' : ''}` : ''}.${result.moved ? ` ${result.moved} older file${result.moved > 1 ? 's were' : ' was'} moved to ${result.backup}.` : ''}`);
        for (const f of result.failed ?? []) lost.push({ ...files.find((x) => x.file === f.file), why: f.why });
      } else {
        const zip = {};
        for (const y of yamls) zip[`Players/${y.name}`] = strToU8(y.text);
        let n = 0;
        for (const f of files) {
          setBusy(`Getting ${f.game} (${++n} of ${files.length})…`);
          try {
            const bytes = f.release ? await apworldBytes(f.id, f.release) : await getFile(`custom:${f.custom}`);
            if (!bytes) throw new Error('missing');
            zip[`custom_worlds/${f.file}`] = [new Uint8Array(bytes), { level: 0 }];
          } catch { lost.push(f); }
        }
        if (lost.length) zip['Get these too.txt'] = strToU8(`These .apworlds aren't in this zip. Put them in Archipelago's custom_worlds folder.\r\n\r\n${lost.map((f) => `${f.game}: ${f.release?.url ?? (f.links ? f.links.map((l) => l[1]).join('  or  ') || 'no link on the sheet' : null) ?? `ask ${f.by || 'the person who added it'} for ${f.file}`}`).join('\r\n')}\r\n`);
        saveFile(`${safe(state.doc.name)}.zip`, zipSync(zip));
        setDone(lost.length ? 'Downloaded, except for the files below.' : 'Downloaded. Unzip it into your Archipelago folder.');
      }
      setMissing(lost);
    } catch (error) { notice(`That didn't work. ${error.message}`, 'bad'); }
    setBusy(null);
    return undefined;
  }
  // Working out the shortest route takes longer than everything else together once there are many players.
  const playthrough = route ?? players.length <= 5;
  async function make() {
    setMade(null); setDone(null); setMissing([]);
    let job, stopped = false;
    const step = (text) => { if (stopped) throw Object.assign(new Error('Stopped.'), { kind: 'stopped' }); setMaking({ text, stop: () => { stopped = true; if (job) job.stop(); else setMaking({ text: 'Stopping', stop() {} }); } }); };
    try {
      step('Getting everything together');
      const files = await neededFiles(players), yamls = await collect(players, catalog.ap), ready = [];
      const clash = files.find((f) => f.clash) ?? players.filter((p) => p.src?.type === 'core').map((p) => files.find((f) => f.game === p.game)).find(Boolean);
      if (clash) throw Object.assign(new Error(`Two players use different versions of ${clash.game}. Archipelago can only load one, so pick the same version for both.`), { kind: 'clash' });
      for (const f of files) {
        step(`Getting ${f.game}`);
        const bytes = f.links ? null : await (f.release ? apworldBytes(f.id, f.release) : getFile(`custom:${f.custom}`)).catch(() => null);
        if (!bytes) throw Object.assign(new Error(f.links ? 'Its .apworld has to be downloaded by hand. Add the file on the Options page first.' : f.custom ? `Only ${f.by || 'whoever added it'} has this .apworld. Ask them to generate, or add the same file here.` : "Its .apworld couldn't be downloaded. Try again in a minute."), { kind: 'file', game: f.game });
        ready.push({ file: f.file, bytes });
      }
      step('Starting');
      job = generate({ yamls, files: ready, games: players.map((p) => p.game), playthrough }, step);
      const result = await job.done;
      saveFile(result.name, result.bytes);
      setMade(result);
    } catch (e) { if (e.kind !== 'stopped') setMade({ error: { kind: e.kind, game: e.game, text: e.message, trace: e.trace } }); }
    setMaking(null);
  }
  const ap = state.archipelago, together = state.room.state !== 'off', waiting = players.filter((p) => !p.done), held = together && !allDone(state.doc) && !early;
  const names1 = [...new Set(waiting.map((p) => p.byName || p.name))];
  return html`<main class="pane export"><div class="wide2"><div class="left"><h1>${bad ? `${bad} thing${bad > 1 ? 's' : ''} to fix` : 'Ready to export'}</h1>
    <p class="dim">${players.length} ${players.length === 1 ? 'player' : 'players'} in ${state.doc.name || 'this multiworld'}${together ? `, ${players.length - waiting.length} done` : ''}.</p>
    ${rows.map(([p, r]) => html`<div class=${`card${p.id === shown.id ? ' on' : ''}`} data-a=${`export:${p.id}`}><div><b>${p.game}</b><small>${safe(p.name)}.yaml, ${sourceLabel(p.src)}</small></div><span class=${r.tone}>${r.text}${together && html`<small class=${p.done ? 'good' : ''}>${p.done ? 'Done' : `${p.byName || p.name} isn't done yet`}</small>`}</span>
      ${r.fix && mayEdit(p) && html`<button class="second" onClick=${r.fix[1]}>${r.fix[0]}</button>`}<button class="link" onClick=${() => set({ sel: p.id })}>View</button><button class="link" onClick=${() => select(p.id)}>Edit</button></div>`)}
    <div class="head"><h2>${safe(shown.name)}.yaml</h2><button class="link" onClick=${() => navigator.clipboard.writeText(yamlOf(shown, true)).then(() => notice('Copied.'), () => notice("Couldn't copy it.", 'bad'))}>Copy</button><button class="link" onClick=${() => saveFile(`${safe(shown.name)}.yaml`, yamlOf(shown, true))}>Download</button></div>
    <div class="pane code tall"><${YamlView} text=${yamlOf(shown, true)} /></div></div>
    <div class="box"><h2>What you'll get</h2>
      <label class="check"><input type="checkbox" checked=${state.oneFile} onChange=${(e) => setPref('oneFile', e.target.checked)} />Put every player in one YAML file</label>
      <label class="check"><input type="checkbox" checked=${state.withFiles} onChange=${(e) => setPref('withFiles', e.target.checked)} />Include the .apworld files</label>
      ${host && ap && html`<label class="check"><input type="checkbox" checked=${clear} onChange=${(e) => setClear(e.target.checked)} />Move other YAMLs out of Players</label>`}
      <pre>${tree}</pre>
      ${held ? html`<div class="missing" role="status"><p><b>Waiting for ${names1.slice(0, 3).join(', ')}${names1.length > 3 ? ` and ${names1.length - 3} more` : ''}</b></p><p>Once every game is marked done, anyone here can download the zip.</p><button class="link" onClick=${() => setEarly(true)}>Download it now anyway</button></div>` : host ? html`${ap ? html`<button class="main" disabled=${!!busy} onClick=${() => run('folder')}>${busy ?? 'Save to my Archipelago folder'}</button>` : html`<button class="main" onClick=${() => host.call('pickFolder').then((r) => r && set({ archipelago: r }), (e) => notice(e.message, 'bad'))}>Find my Archipelago folder</button>`}<button class="second" disabled=${!!busy} onClick=${() => run('zip')}>Save as a .zip</button>`
        : html`<button class="main" disabled=${!!busy} onClick=${() => run('zip')}>${busy ?? 'Download everything (.zip)'}</button>`}
      ${!held && html`<div class="make"><h2>Skip the launcher</h2><p class="dim">Generates the multiworld right here with Archipelago ${catalog.ap}, ready to upload and play.</p>
        <label class="check"><input type="checkbox" disabled=${!!making} checked=${playthrough} onChange=${(e) => setRoute(e.target.checked)} />Add a full playthrough to the spoiler log (slow with many players)</label>
        ${making ? html`<p role="status"><span class="spin"></span>${making.text}…</p><button class="second" onClick=${making.stop}>Stop</button>` : html`<button class="second" disabled=${!!busy || bad > 0} onClick=${make}>Generate the multiworld</button>${bad > 0 && html`<p class="dim">Fix what's marked in red first.</p>`}`}
        ${made && html`<${Generated} made=${made} again=${() => saveFile(made.name, made.bytes)} />`}</div>`}
      ${done && html`<p class="good" role="status">${done}${host && ap ? html` <button class="link" onClick=${() => host.call('openFolder')}>Open the folder</button>` : ''}</p>`}
      ${missing.length > 0 && html`<div class="missing">${missing.map((f) => html`<p>${f.release ? html`<a href=${f.release.url} target="_blank" rel="noreferrer" onClick=${openLink}>${f.file}</a>` : f.links ? html`${f.file}: ${f.links.length ? f.links.map(([l, u], i) => html`${i > 0 && ', '}<a href=${u} target="_blank" rel="noreferrer" onClick=${openLink}>${l}</a>`) : 'the sheet has no link for it'}` : html`${f.file}: ask ${f.by || 'whoever added it'} for this one`}</p>`)}<p class="dim">Put ${missing.length > 1 ? 'these' : 'this'} in Archipelago's custom_worlds folder.</p></div>`}
      <p class="dim">${host ? (ap ? html`Goes into ${ap.path}. Files it replaces are kept in a backup folder. <button class="link" onClick=${() => host.call('pickFolder').then((r) => r && set({ archipelago: r }), (e) => notice(e.message, 'bad'))}>Change</button>` : "Archipelago wasn't found in the usual place.") : 'Unzip it into your Archipelago folder. The Windows app does this step for you.'}</p>
    </div></div></main>`;
}
function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}
