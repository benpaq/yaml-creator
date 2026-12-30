// Other people's cursors, pinned to the same option or game they're pointing at, whatever size their window is.
//
// Updates arrive about 16 times a second at best, and late ones bunch up. Between them each cursor is moved by
// dead reckoning: it keeps going at the speed it last reported, for a moment, then eases into the real position.
import { html, useEffect, useRef } from './lib.js';
import { state, room } from './store.js';

const COAST = 0.25;    // seconds to keep going without news
const EASE = 0.055;    // seconds to close about two thirds of the gap

export function Cursors() {
  const box = useRef(), here = useRef(new Map());
  const wanted = state.room.people.filter((p) => p.at?.a && p.at.v === state.view && (state.view !== 'options' || p.at.p === state.sel));
  const live = useRef(wanted); live.current = wanted;
  const now = performance.now();
  for (const p of wanted) { const old = here.current.get(p.id); if (old?.at !== p.at) here.current.set(p.id, { ...old, at: p.at, since: now }); }
  useEffect(() => {
    if (!wanted.length) return undefined;
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let frame, last = performance.now();
    const step = (t) => {
      const dt = Math.min(0.1, (t - last) / 1000); last = t;
      for (const el of box.current?.children ?? []) {
        const c = here.current.get(el.dataset.id), p = live.current.find((x) => x.id === el.dataset.id);
        const target = c && p && document.querySelector(`[data-a="${CSS.escape(c.at.a)}"]`), r = target?.getBoundingClientRect(), pane = target?.closest('.pane')?.getBoundingClientRect();
        if (!r?.width) { el.style.visibility = 'hidden'; if (c) c.x = undefined; continue; }
        const ahead = calm.matches ? 0 : Math.min(COAST, Math.max(0, (t - c.since) / 1000));
        const x = r.left + r.width * ((c.at.x ?? 0.5) + (c.at.vx || 0) * ahead), y = r.top + r.height * ((c.at.y ?? 0.5) + (c.at.vy || 0) * ahead);
        const k = c.x === undefined || calm.matches ? 1 : 1 - Math.exp(-dt / EASE);
        c.x = c.x === undefined ? x : c.x + (x - c.x) * k; c.y = c.y === undefined ? y : c.y + (y - c.y) * k;
        el.style.visibility = pane && (c.y < pane.top - 4 || c.y > pane.bottom || c.x > pane.right) ? 'hidden' : 'visible';
        el.style.transform = `translate(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px)`;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [wanted.length > 0]);
  return html`<div class="cursors" aria-hidden="true" ref=${box}>${wanted.map((p) => html`<div class="cursor" key=${p.id} data-id=${p.id} style=${`--who:${p.c};visibility:hidden`}><svg width="22" height="24" viewBox="0 0 22 24"><path d="M2 2l17 9-8 2-4 8z" /></svg><span>${p.n}</span></div>`)}</div>`;
}

/** Tells the room where this person's mouse is and how fast it's going. Returns a function that stops it. */
export function shareCursor() {
  let mouse = null, before = null, still;
  const report = (moving) => {
    if (room.state !== 'on') return;
    const base = { v: state.view, ...(state.view === 'options' ? { p: state.sel, g: document.querySelector('.tabs [aria-pressed=true]')?.dataset.a.slice(4) } : {}) };
    const el = mouse && document.elementFromPoint(mouse.x, mouse.y)?.closest('[data-a]'), r = el?.getBoundingClientRect();
    if (!r?.width) return void room.at(base);
    const near = (n) => +n.toFixed(3);
    room.at({ ...base, a: el.dataset.a, x: near((mouse.x - r.left) / r.width), y: near((mouse.y - r.top) / r.height), vx: moving ? near(mouse.vx / r.width) : 0, vy: moving ? near(mouse.vy / r.height) : 0 });
  };
  const stop = () => { clearTimeout(still); still = setTimeout(() => report(false), 90); };  // so nobody's cursor coasts past where it stopped
  const move = (e) => {
    const t = e.timeStamp / 1000, dt = before ? t - before.t : 1;
    const f = dt > 0.15 ? 0 : 1 - Math.exp(-dt / 0.05), vx = before && dt > 0 ? (e.clientX - before.x) / dt : 0, vy = before && dt > 0 ? (e.clientY - before.y) / dt : 0;
    mouse = { x: e.clientX, y: e.clientY, vx: (mouse?.vx ?? 0) * (1 - f) * (f ? 1 : 0) + vx * f, vy: (mouse?.vy ?? 0) * (1 - f) * (f ? 1 : 0) + vy * f };
    before = { t, x: e.clientX, y: e.clientY };
    report(true); stop();
  };
  const scroll = () => { if (mouse) stop(); };
  addEventListener('pointermove', move); document.addEventListener('scroll', scroll, true);
  return () => { removeEventListener('pointermove', move); document.removeEventListener('scroll', scroll, true); clearTimeout(still); };
}
