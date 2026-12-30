// Box art. The nightly job matches each game to its cover on IGDB, and the picture comes straight from IGDB.
import { html, useState, useEffect } from './lib.js';
import { entryOf } from './catalog.js';
import { openLink } from './host.js';

const TONES = ['#c97682', '#d9a07d', '#eee391', '#75c275', '#767ebd', '#ca94c2'];  // the Archipelago logo's colours
const toneOf = (s) => { let n = 7; for (const c of s) n = (n * 31 + c.codePointAt(0)) >>> 0; return TONES[n % TONES.length]; };

/** A game's cover, or a plain tile with its name when there's no picture for it. */
export function Cover({ g, name = g?.n ?? '', size = 'big' }) {
  const [broken, setBroken] = useState(false), id = g?.c;
  useEffect(() => setBroken(false), [id]);
  if (id && !broken) return html`<span class=${`cover ${size}`}><img src=${`https://images.igdb.com/igdb/image/upload/t_cover_${size === 'tiny' ? 'small' : 'big'}/${id}.jpg`} alt="" loading="lazy" decoding="async" onError=${() => setBroken(true)} /></span>`;
  const short = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 3).map((w) => [...w][0]).join('').toUpperCase();
  return html`<span class=${`cover ${size} tile`} style=${`--tone:${toneOf(name)}`} aria-hidden="true"><b>${size === 'tiny' ? short : name}</b></span>`;
}
export const PlayerCover = ({ p, size = 'tiny' }) => html`<${Cover} g=${entryOf(p)} name=${p.game} size=${size} />`;

const Link = ({ to, children }) => html`<a href=${to} target="_blank" rel="noreferrer" onClick=${openLink}>${children}</a>`;
const list = (links) => links.map(([l, u], i) => html`${i > 0 && ', '}<${Link} to=${u}>${l}<//>`);

/** Every link the sheet has for a game. Shown on its page, always with the download first. */
export function GameLinks({ g }) {
  if (!g) return null;
  return html`<p class="links">${g.l?.length ? html`<span>Download: ${list(g.l)}</span>` : html`<span class="dim">The sheet has no download link for this game.</span>`}
    ${g.g?.length > 0 && html`<span>Setup: ${list(g.g)}</span>`}${g.d?.length > 0 && html`<span>Help: ${list(g.d)}</span>`}</p>`;
}
/** For games that can't be downloaded automatically: what to do instead. */
export function ByHand({ g, onFile, disabled }) {
  const pick = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onFile(f); };
  const discord = /discord\.com/.test(g?.l?.[0]?.[1] ?? '');
  return html`<div class="byhand"><b>This one can't download by itself</b><ol><li>${g?.l?.length ? html`Get the .apworld here: ${list(g.l)}${discord ? ". It's on Discord, so you may have to join that server first." : ''}` : 'Find its .apworld. The sheet has no link for it, so try its help thread.'}</li>
    <li>Drop the file anywhere on this page, or <label class=${`link${disabled ? ' off' : ''}`}>pick it<input type="file" accept=".apworld" class="vh" disabled=${disabled} onChange=${pick} /></label>.</li></ol></div>`;
}
