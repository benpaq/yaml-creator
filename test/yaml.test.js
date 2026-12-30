import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openYaml, readOptions, writeYaml, checkNames, checkOptions } from '../site/js/yamlio.js';

const defs = { presets: {}, groups: [{ name: 'Main', options: [
  { id: 'goal', name: 'Goal', kind: 'choice', default: 'easy', choices: [['easy', 'Easy'], ['hard', 'Hard'], ['off', 'Off']], aliases: { simple: 'easy' } },
  { id: 'coins', name: 'Coins', kind: 'range', default: 5, min: 0, max: 100, special: [['lots', 90]] },
  { id: 'link', name: 'Death Link', kind: 'toggle', default: false },
  { id: 'gen', name: 'Gen', kind: 'dict', fixed: true, default: { tiny: 0.0000009 } },
] }] };
const open = (text) => { const { players: [p], problems } = openYaml(text); return { p, problems, ...readOptions(p.section, defs) }; };

test('reads what people really write', () => {
  const r = open('name: A\ngame: G\nG:\n  goal: Simple\n  coins: lots\n  link: on\n');
  assert.deepEqual(r.opts, { coins: 90, link: true });
  assert.equal(open('name: A\ngame: G\nG:\n  goal: off\n').opts.goal, 'off');
});
test('a weight table with one live row is just that value', () => {
  assert.equal(open('game: G\nname: A\nG:\n  goal: {easy: 0, hard: 50, random: 0}\n').opts.goal, 'hard');
  assert.deepEqual(open('game: G\nname: A\nG:\n  goal: {easy: 1, hard: 3}\n').opts.goal, { $w: [['easy', 1], ['hard', 3]] });
});
test('writes words Python would turn into true or false in quotes, and small numbers it can read', () => {
  const text = writeYaml({ name: 'A', game: 'G', opts: { goal: 'off', link: true } }, defs, { ap: '0.6.8', version: '1.2.0' });
  assert.match(text, /goal: "off"/);
  assert.match(text, /link: "true"/);
  assert.match(text, /tiny: 9\.0e-7/);
  assert.match(text, /G: 1\.2\.0/);
});
test('keeps triggers, unknown options and other top-level settings', () => {
  const src = 'name: A\ngame: G\nlinked: yes please\nG:\n  gone: 4\n  triggers: [{option_name: goal}]\n';
  const r = open(src), text = writeYaml({ name: 'A', game: 'G', opts: r.opts, extra: { ...r.p.extra, game: r.game } }, defs, {});
  assert.deepEqual(r.unknown, ['gone']);
  for (const word of ['gone: 4', 'option_name: goal', 'linked: yes please']) assert.ok(text.includes(word), word);
});
test('says what is wrong instead of failing', () => {
  assert.match(openYaml('just: words').problems[0], /game/);
  assert.equal(openYaml('a: [1,').players.length, 0);
  assert.equal(checkNames([{ id: '1', name: 'Ben' }, { id: '2', name: 'ben' }, { id: '3', name: 'x'.repeat(17) }, { id: '4', name: 'P{number}' }, { id: '5', name: 'P{number}' }])['4'], undefined);
  assert.equal(checkOptions({ opts: { coins: 400 } }, defs).length, 1);
});
