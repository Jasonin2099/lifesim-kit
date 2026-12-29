import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { simulate, strategies } from '../engine/autoplay.js';
import { createGame } from '../engine/game.js';

const pack = JSON.parse(readFileSync(new URL('../packs/first-job/pack.json', import.meta.url)));
const simulateCli = (...args) => spawnSync(process.execPath, ['tools/simulate.mjs', ...args], {
  cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8',
});

test('simulate curve skips empty turns instead of leaving holes that crash --curve', () => {
  // first-job, first bot, seed 1: every pool event is once, so turn 5 has nothing to show
  // and the run jumps to the turn-6 review. The curve used to be a sparse array; --curve
  // then threw on the hole, and --json wrote null.
  const g = createGame(pack, { seed: 1 });
  const turns = new Set();
  while (!g.state.ended) { turns.add(g.state.turn); g.choose(strategies.first(g)); }
  assert.deepEqual([...turns], [1, 2, 3, 4, 6]);

  const r = simulate(pack, strategies.first, 2, 1);
  assert.deepEqual(r.curve.map((c) => c.turn), [1, 2, 3, 4, 6]);
  assert.equal(r.curve.some((c) => c == null), false);
  assert.equal(JSON.parse(JSON.stringify(r.curve)).some((c) => c == null), false);
  for (const c of r.curve) {
    assert.equal(typeof c.turn, 'number');
    assert.ok(c.runs >= 1 && c.runs <= 2);
    assert.equal(typeof c.median.energy, 'number');
  }

  const cli = simulateCli('--n', '2', '--bot', 'first', '--curve');
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /median at the start of each turn/);
  assert.match(cli.stdout, /^\s+6\s+energy /m);
  assert.doesNotMatch(cli.stderr, /Cannot read properties of undefined/);
});

test('simulate --curve works on the default pack and every bot', () => {
  const cli = simulateCli('--n', '5', '--curve');
  assert.equal(cli.status, 0, cli.stderr);
  for (const bot of ['random', 'first', 'reckless', 'max-energy', 'max-mood', 'max-skill', 'max-money'])
    assert.match(cli.stdout, new RegExp(`\\[${bot}\\] median at the start of each turn`));
});

test('simulate rejects a non-finite seed so runs are not silently identical', () => {
  assert.throws(() => simulate(pack, strategies.first, 3, NaN), /seed must be a finite number/);
  assert.throws(() => simulate(pack, strategies.first, 3, Infinity), /seed must be a finite number/);
  // seed 0 is valid and must stay deterministic
  const a = simulate(pack, strategies.random, 4, 0);
  const b = simulate(pack, strategies.random, 4, 0);
  assert.deepEqual(a.endings, b.endings);
  assert.deepEqual(a.stats, b.stats);
  const other = simulate(pack, strategies.random, 4, 1);
  assert.notDeepEqual(a.stats, other.stats);

  const bad = simulateCli('--n', '3', '--seed', 'foo', '--bot', 'first');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /--seed must be a finite number/);
  const missing = simulateCli('--n', '3', '--bot', 'first', '--seed');
  assert.notEqual(missing.status, 0);
  const zero = simulateCli('--n', '2', '--seed', '0', '--bot', 'first');
  assert.equal(zero.status, 0, zero.stderr);
});

test('simulate rejects n that is not a whole number of runs', () => {
  assert.throws(() => simulate(pack, strategies.first, 0, 1), /n must be a whole number >= 1/);
  assert.throws(() => simulate(pack, strategies.first, 1.5, 1), /n must be a whole number >= 1/);
  assert.throws(() => simulate(pack, strategies.first, NaN, 1), /n must be a whole number >= 1/);
  for (const n of ['0', 'foo', '1.5', '-3']) {
    const cli = simulateCli('--n', n, '--bot', 'first');
    assert.notEqual(cli.status, 0, n);
    assert.match(cli.stderr, /--n must be a whole number >= 1/);
  }
});

test('simulate refuses an invalid pack before playing any runs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lifesim-'));
  const file = join(dir, 'bad.json');
  writeFileSync(file, JSON.stringify({
    id: 'bad', turns: 2, stats: { a: { initial: 0 } },
    events: [{ id: 'e', choices: [{ label: 'ok' }] }],
    endings: [{ id: 'win', when: { stat: 'a', min: 1 } }],
  }));
  const cli = simulateCli(file, '--n', '2', '--bot', 'first');
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /invalid pack/);
  assert.match(cli.stderr, /fallback ending/);
  assert.doesNotMatch(cli.stdout, /\[first\]/);
});
