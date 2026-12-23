import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame, loadGame, validatePack, packWarnings } from '../engine/game.js';
import { check } from '../engine/conditions.js';
import { applyEffect } from '../engine/effects.js';
import { next, pickWeighted } from '../engine/rng.js';
import { playRun, strategies, botsFor, simulate } from '../engine/autoplay.js';

const pack = JSON.parse(readFileSync(new URL('../packs/first-job/pack.json', import.meta.url)));

test('sample pack is valid', () => assert.ok(validatePack(pack)));

test('same seed, same run', () => {
  const a = playRun(pack, strategies.random, 123).state, b = playRun(pack, strategies.random, 123).state;
  assert.deepEqual(a.log, b.log);
});

test('every run ends with an ending', () => {
  for (let i = 0; i < 300; i++) assert.ok(playRun(pack, strategies.random, i).state.ending);
});

test('fixed event comes first on its turn', () => {
  const g = createGame(pack, { seed: 1 });
  assert.equal(g.current().id, 'day_one');
});

test('save / load continues identically', () => {
  const g = createGame(pack, { seed: 9 });
  g.choose(0); g.choose(0);
  const g2 = loadGame(pack, g.save());
  while (!g.state.ended) { g.choose(0); g2.choose(0); }
  assert.deepEqual(g.state, g2.state);
});

test('stats are clamped', () => {
  const g = playRun(pack, strategies.greedy('energy'), 5);
  assert.ok(g.state.stats.energy <= 100);
});

test('conditions', () => {
  const s = { stats: { a: 5 }, flags: { f: true }, turn: 2, seen: ['x'] };
  assert.ok(check(s, { stat: 'a', min: 5 }));
  assert.ok(!check(s, { stat: 'a', max: 4 }));
  assert.ok(check(s, { all: [{ flag: 'f' }, { seen: 'x' }, { turn: { min: 2 } }] }));
  assert.ok(check(s, { any: [{ flag: 'g' }, { not: { flag: 'g' } }] }));
  assert.ok(check(s, { flag: 'g', eq: false }));
  assert.throws(() => check(s, { bogus: 1 }));
});

test('validator catches mistakes', () => {
  const bad = structuredClone(pack);
  bad.events[0].choices[0].effect.hapiness = 1;
  bad.endings = bad.endings.filter((e) => e.when);
  assert.throws(() => validatePack(bad), /unknown stat "hapiness"[\s\S]*fallback ending/);
});

test('warnings for turn ranges outside the pack', () => {
  assert.deepEqual(packWarnings(pack), []);
  const p = structuredClone(pack);
  const T = p.turns;
  p.events[0].turns = [T + 1, T + 3];
  p.events[1].turns = [0, 2];
  p.events[2].turns = [3, 2];
  p.events[3].fixed = T + 1;
  const w = packWarnings(p);
  assert.equal(w.length, 4);
  assert.match(w[0], /outside 1\.\.\d+, the event can never appear/);
  assert.match(w[1], /goes past/);
  assert.match(w[2], /reversed/);
  assert.match(w[3], /fixed turn/);
  assert.ok(validatePack(p)); // warnings only, still loads
});

test('unavailable choice is rejected', () => {
  const p = structuredClone(pack);
  p.events[0].choices[1].when = { flag: 'nope' };
  const g = createGame(p, { seed: 1 });
  assert.equal(g.choices().length, 1);
  assert.throws(() => g.choose(1));
});

test('every sample-pack event is seen by some bot', () => {
  const bots = [strategies.random, strategies.first, ...Object.keys(pack.stats).map((k) => strategies.greedy(k))];
  const seen = new Set();
  for (const bot of bots) for (let i = 0; i < 300; i++) for (const id of playRun(pack, bot, i).state.seen) seen.add(id);
  const never = pack.events.map((e) => e.id).filter((id) => !seen.has(id));
  assert.deepEqual(never, []);
});

test('reckless bot picks the choice with the biggest total delta', () => {
  const p = structuredClone(pack);
  p.events[0].choices = [
    { text: 'calm', effect: { energy: 1 } },
    { text: 'wild', effect: { energy: -20, money: 15 } },
    { text: 'gamble', chance: 0.5, success: { effect: { money: 30 } }, failure: { effect: { energy: -2 } } },
  ];
  const g = createGame(p, { seed: 1 });
  assert.equal(strategies.reckless(g), 1);
  assert.ok(playRun(pack, strategies.reckless, 3).state.ending);
});

test('a careless bot can burn out, a random player almost never does', () => {
  const rate = (pick) => {
    let n = 0;
    for (let i = 0; i < 1000; i++) if (playRun(pack, pick, 1 + i * 7919).state.ending === 'burned_out') n++;
    return n;
  };
  // reckless used to burn out only because it mis-scored choices (see the bot scoring test);
  // scored properly it ends close to empty but alive, and chasing skill is what burns you out
  assert.ok(rate(strategies.greedy('skill')) > 0, 'burned_out should be reachable by the max-skill bot');
  assert.ok(simulate(pack, strategies.reckless, 200).stats.energy.sort((a, b) => a - b)[100] < 20, 'reckless should run energy down');
  assert.ok(rate(strategies.random) < 50, 'burned_out should stay rare for a random player');
});

test('bots score choices the way choose() applies them', () => {
  const p = structuredClone(pack);
  const pickWith = (bot, choices) => { p.events[0].choices = choices; return bot(createGame(p, { seed: 1 })); };
  // flag / unflag are names, not amounts (used to make the score NaN, so such a choice was never picked)
  assert.equal(pickWith(strategies.reckless, [{ label: 'a', effect: { mood: 1 } }, { label: 'b', effect: { money: 50, flag: 'x' } }]), 1);
  // a [lo, hi] range counts as its middle (was NaN for reckless, a string for greedy)
  assert.equal(pickWith(strategies.reckless, [{ label: 'a', effect: { mood: 1 } }, { label: 'b', effect: { money: [100, 300] } }]), 1);
  assert.equal(pickWith(strategies.greedy('money'), [{ label: 'a', effect: { money: 5 } }, { label: 'b', effect: { money: [100, 300] } }]), 1);
  // greedy weighs the failure too: +30 or -100 at even odds is worse than a sure +10
  assert.equal(pickWith(strategies.greedy('money'), [{ label: 'a', effect: { money: 10 } },
    { label: 'b', chance: 0.5, success: { effect: { money: 30 } }, failure: { effect: { money: -100 } } }]), 0);
  // with `chance` and `success`, the choice's own effect is never applied, so it doesn't count
  assert.equal(pickWith(strategies.greedy('money'), [{ label: 'a', effect: { money: 10 } },
    { label: 'b', effect: { money: 100 }, chance: 0.5, success: { effect: { money: 0 } } }]), 0);
  // without `success`, the choice's own effect is the success
  assert.equal(pickWith(strategies.greedy('money'), [{ label: 'a', effect: { money: 10 } },
    { label: 'b', effect: { money: 100 }, chance: 0.5 }]), 1);
});

test('botsFor lists every bot, or just the one asked for', () => {
  const all = botsFor(pack);
  assert.ok(all.random && all.first && all.reckless);
  for (const k of Object.keys(pack.stats)) assert.ok(all['max-' + k]);
  assert.deepEqual(Object.keys(botsFor(pack, 'reckless')), ['reckless']);
  assert.throws(() => botsFor(pack, 'nope'), /unknown bot/);
});

test('text placeholders', async () => {
  const { fill } = await import('../engine/text.js');
  const s = { turn: 2, stats: { money: 340 }, flags: { promoted: true } };
  assert.equal(fill('Savings {stat:money}, month {turn}/{turns}', s, pack), `Savings 340, month 2/${pack.turns}`);
  assert.equal(fill('{flag:promoted?yes|no} {flag:fired?yes|no}', s, pack), 'yes no');
  assert.equal(fill('{stat:bogus} {flag:x} {other}', s, pack), '{stat:bogus} {flag:x} {other}');
  assert.equal(fill(undefined, s, pack), undefined);
});

test('warnings for flags checked but never set, and set but never checked', () => {
  const p = structuredClone(pack);
  p.endings.unshift({ id: 'ghost', when: { not: { flag: 'typo_flag' } }, title: 'x', text: 'x' });
  p.events[0].choices[1].effect.flag = 'lonely';
  const w = packWarnings(p);
  assert.ok(w.includes('flag "typo_flag" is checked but never set'), w.join('\n'));
  assert.ok(w.includes('flag "lonely" is set but never checked'), w.join('\n'));
});

test('cooldown keeps a repeatable event away for n turns', () => {
  const p = {
    id: 'cd', turns: 8, perTurn: 1, stats: { x: { initial: 0 } },
    events: [
      { id: 'tick', once: false, cooldown: 2, weight: 1000, choices: [{ label: 'ok', effect: { x: 1 } }] },
      { id: 'filler', once: false, choices: [{ label: 'ok' }] },
    ],
    endings: [{ id: 'end' }],
  };
  assert.deepEqual(packWarnings(p), []);
  for (let seed = 1; seed <= 20; seed++) {
    const turns = playRun(p, strategies.first, seed).state.log.filter((l) => l.event === 'tick').map((l) => l.turn);
    assert.deepEqual(turns, [1, 4, 7], `seed ${seed}`);
  }
  // without a cooldown the heavy event shows up every turn
  const q = structuredClone(p); delete q.events[0].cooldown;
  assert.equal(playRun(q, strategies.first, 1).state.log.filter((l) => l.event === 'tick').length, 8);
  // cooldown survives save / load (it reads the run log)
  const g = createGame(p, { seed: 3 }); g.choose(0); g.choose(0);
  const g2 = loadGame(p, g.save());
  while (!g.state.ended) { g.choose(0); g2.choose(0); }
  assert.deepEqual(g.state, g2.state);
});

test('cooldown is validated and warned about', () => {
  const p = structuredClone(pack);
  p.events[1].cooldown = -1;
  assert.throws(() => validatePack(p), /cooldown must be a whole number/);
  p.events[1].cooldown = 2; // once defaults to true
  p.events[0].cooldown = 1; p.events[0].once = false; // day_one is fixed
  const w = packWarnings(p);
  assert.ok(w.some((x) => /lunch: cooldown has no effect unless once is false/.test(x)), w.join('\n'));
  assert.ok(w.some((x) => /day_one: cooldown has no effect on a fixed event/.test(x)), w.join('\n'));
});

test('onEnter applies once when the event is shown, before choosing, and survives save / load', () => {
  const p = {
    id: 'oe', turns: 3, perTurn: 1, stats: { x: { initial: 10, min: 0, max: 20 } },
    events: [
      { id: 'storm', fixed: 2, onEnter: { x: -4, flag: 'wet' }, choices: [
        { label: 'dry off', when: { flag: 'wet' }, effect: { unflag: 'wet' } },
        { label: 'never shown', when: { flag: 'wet', eq: false } },
      ] },
      { id: 'calm', once: false, choices: [{ label: 'ok', effect: { x: 1 } }] },
    ],
    endings: [{ id: 'end' }],
  };
  assert.deepEqual(packWarnings(p), []);
  const g = createGame(p, { seed: 1 });
  assert.equal(g.current().id, 'calm');
  assert.deepEqual(g.entered(), []);
  g.choose(0); // turn 1 -> 2: storm is shown and its onEnter runs now
  assert.equal(g.current().id, 'storm');
  assert.equal(g.state.stats.x, 7);
  assert.deepEqual(g.entered(), [{ key: 'x', delta: -4 }]);
  assert.deepEqual(g.choices().map((c) => c.index), [0]); // choice conditions see the onEnter flag
  // loading a save made while storm is showing must not apply it again
  const g2 = loadGame(p, g.save());
  assert.equal(g2.state.stats.x, 7);
  g.choose(0); g2.choose(0);
  assert.deepEqual(g.state, g2.state);
  assert.equal(g.state.stats.x, 7);
  assert.deepEqual(g.state.log[1].entered, [{ key: 'x', delta: -4 }]);
  assert.equal(g.state.log[0].entered, undefined);
  // onEnter on the very first event of a run
  const q = structuredClone(p); q.events[0].fixed = 1;
  assert.equal(createGame(q, { seed: 1 }).state.stats.x, 6);
});

test('an onEnter that meets an immediate ending ends the run at once, without showing choices', () => {
  const p = {
    id: 'oe-end', turns: 5, perTurn: 1, stats: { hp: { initial: 3, min: 0, max: 9 } },
    events: [
      { id: 'trap', fixed: 2, onEnter: { hp: -5 }, choices: [{ label: 'never picked', effect: { hp: 9 } }] },
      { id: 'walk', once: false, choices: [{ label: 'ok' }] },
    ],
    endings: [{ id: 'dead', immediate: true, when: { stat: 'hp', max: 0 } }, { id: 'end' }],
  };
  const g = createGame(p, { seed: 1 });
  assert.equal(g.current().id, 'walk');
  g.choose(0); // turn 2: trap's onEnter drops hp to 0
  assert.equal(g.state.ended, true);
  assert.equal(g.state.ending, 'dead');
  assert.equal(g.current(), null);
  assert.deepEqual(g.choices(), []);
  assert.equal(g.state.stats.hp, 0);
  const last = g.state.log.at(-1);
  assert.equal(last.event, 'trap');
  assert.equal(last.choice, null);
  assert.deepEqual(last.entered, [{ key: 'hp', delta: -3 }]);
  // the same on the very first event, and the simulator counts it once
  const q = structuredClone(p); q.events[0].fixed = 1;
  assert.equal(createGame(q, { seed: 1 }).state.ending, 'dead');
  const r = simulate(q, strategies.first, 3);
  assert.deepEqual(r.endings, { dead: 3 });
  assert.deepEqual(r.steps, { dead: 1 }); // the onEnter ending is one step, not two
  assert.deepEqual(r.onEnter, { trap: { shown: 3, runs: 3, delta: { hp: -9 } } });
});

test('onEnter stats are validated, onEnter flags count as set', () => {
  const p = structuredClone(pack);
  p.events[1].onEnter = { enregy: -5 };
  assert.throws(() => validatePack(p), /onEnter: unknown stat "enregy"/);
  p.events[1].onEnter = { flag: 'only_from_on_enter' };
  p.endings.unshift({ id: 'x', when: { flag: 'only_from_on_enter' }, title: 'x', text: 'x' });
  assert.ok(!packWarnings(p).some((w) => w.includes('only_from_on_enter')));
});

test('simulate reports how often onEnter fired and what it really changed (after clamping)', () => {
  // x starts at 3, min 0: the first drain takes 3 (clamped), the second only what turn 2 added back
  const p = {
    id: 'sim-oe', turns: 2, perTurn: 1, stats: { x: { initial: 3, min: 0, max: 9 }, y: {} },
    perTurnEffect: { x: 1 },
    events: [
      { id: 'drain', once: false, onEnter: { x: -5, flag: 'f' }, choices: [{ label: 'ok', effect: { y: 1 } }] },
      { id: 'plain', fixed: 99, choices: [{ label: 'ok' }] },
    ],
    endings: [{ id: 'end' }],
  };
  const r = simulate(p, strategies.first, 4);
  assert.deepEqual(r.onEnter, { drain: { shown: 8, runs: 4, delta: { x: -16 } } }); // per run: -3, then -1
  assert.equal(r.endings.end, 4);
  assert.deepEqual(r.steps, { end: 2 });
  assert.deepEqual(r.stats.x, [0, 0, 0, 0]);
  assert.equal(r.curve.length, 2);
  // packs without onEnter report nothing; the rest of the report is unchanged
  const plain = simulate(pack, strategies.random, 20);
  assert.deepEqual(plain.onEnter, {});
  assert.equal(Object.values(plain.endings).reduce((a, b) => a + b), 20);
});

// every pack under packs/ must load, end every run, and be listed in the demo's ?pack= list
import { readdirSync } from 'node:fs';
const packDirs = readdirSync(new URL('../packs/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const loadPack = (id) => JSON.parse(readFileSync(new URL(`../packs/${id}/pack.json`, import.meta.url)));

test('there is more than one sample pack', () => assert.ok(packDirs.length >= 2));

for (const id of packDirs) {
  test(`pack ${id}: valid, id matches folder, no warnings, every run ends`, () => {
    const p = loadPack(id);
    assert.ok(validatePack(p));
    assert.equal(p.id, id);
    assert.deepEqual(packWarnings(p), []);
    for (let i = 0; i < 200; i++) assert.ok(playRun(p, strategies.random, i).state.ending);
  });
}

test('demo ?pack= list matches the packs folder', () => {
  const src = readFileSync(new URL('../demo/app.js', import.meta.url), 'utf8');
  const list = JSON.parse(src.match(/const PACKS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  assert.deepEqual([...list].sort(), [...packDirs].sort());
});

test('a save from one pack does not load into another', () => {
  const g = createGame(loadPack('night-market'), { seed: 3 });
  g.choose(0);
  assert.throws(() => loadGame(pack, g.save()));
});

test('onEnterChance applies the onEnter only on a seeded roll, and is validated', () => {
  const p = {
    id: 'oe-chance', turns: 1, perTurn: 1, stats: { x: { initial: 5, min: 0, max: 99 } },
    events: [{ id: 'gust', once: false, onEnter: { x: -1 }, onEnterChance: 0.3, choices: [{ label: 'ok' }] }],
    endings: [{ id: 'end' }],
  };
  // over many seeds roughly 30% fire, each seed is reproducible, and a skipped roll leaves entered null
  let fired = 0;
  for (let seed = 1; seed <= 2000; seed++) {
    const g = createGame(p, { seed });
    if (g.state.stats.x === 4) { fired++; assert.deepEqual(g.entered(), [{ key: 'x', delta: -1 }]); }
    else { assert.equal(g.state.stats.x, 5); assert.equal(g.state.entered, null); assert.deepEqual(g.entered(), []); }
    assert.equal(createGame(p, { seed }).state.stats.x, g.state.stats.x);
  }
  assert.ok(fired > 450 && fired < 750, `fired ${fired} / 2000`);
  // 1 always fires, 0 never does
  assert.equal(createGame({ ...p, events: [{ ...p.events[0], onEnterChance: 1 }] }, { seed: 3 }).state.stats.x, 4);
  assert.equal(createGame({ ...p, events: [{ ...p.events[0], onEnterChance: 0 }] }, { seed: 3 }).state.stats.x, 5);
  // validator and warnings
  for (const bad of [1.5, -0.1, '0.5'])
    assert.throws(() => validatePack({ ...p, events: [{ ...p.events[0], onEnterChance: bad }] }), /onEnterChance must be a number from 0 to 1/);
  assert.deepEqual(packWarnings(p), []);
  assert.match(packWarnings({ ...p, events: [{ ...p.events[0], onEnterChance: 0 }] }).join('\n'), /onEnterChance is 0/);
  const { onEnter, ...noOnEnter } = p.events[0];
  assert.match(packWarnings({ ...p, events: [noOnEnter] }).join('\n'), /onEnterChance has no effect without onEnter/);
});

test('effect values: numbers and [lo, hi] only, flag names only; reversed range is a warning', () => {
  const p = {
    id: 'eff', turns: 2, perTurn: 1, stats: { m: { initial: 50, min: 0, max: 100 } },
    perTurnEffect: { m: 1 },
    events: [{ id: 'e', once: false, onEnter: { m: [1, 3] }, choices: [{ label: 'a', effect: { m: -2, flag: 'x', unflag: ['x'] } }] }],
    endings: [{ id: 'end', when: { flag: 'x' } }, { id: 'fallback' }],
  };
  assert.ok(validatePack(p));
  assert.deepEqual(packWarnings(p), []);
  const withEff = (where, eff) => {
    const q = structuredClone(p);
    if (where === 'perTurn') q.perTurnEffect = eff;
    else if (where === 'onEnter') q.events[0].onEnter = eff;
    else if (where === 'success') q.events[0].choices[0] = { label: 'a', chance: 0.5, success: { effect: eff }, failure: { effect: {} } };
    else q.events[0].choices[0].effect = eff;
    return q;
  };
  for (const where of ['perTurn', 'onEnter', 'choice', 'success'])
    for (const bad of [{ m: '3' }, { m: [5] }, { m: [1, 'x'] }, { m: [1, 2, 3] }, { m: null }, { m: NaN }, { flag: 5 }, { unflag: [''] }])
      assert.throws(() => validatePack(withEff(where, bad)), /must be a number or \[lo, hi\]|must be a flag name/, `${where} ${JSON.stringify(bad)}`);
  assert.throws(() => validatePack(withEff('perTurn', { mood: 1 })), /perTurnEffect: unknown stat "mood"/);
  assert.match(packWarnings(withEff('onEnter', { m: [5, 1] })).join('\n'), /e: onEnter: "m" range \[5, 1\] is reversed/);
  assert.match(packWarnings(withEff('perTurn', { m: [3, 0] })).join('\n'), /perTurnEffect: "m" range \[3, 0\] is reversed/);
});

test('applyEffect: [lo, hi] stays in range and hits both ends, clamps, sets and clears flags', () => {
  const p = { stats: { m: { min: 0, max: 100 } } };
  const seen = new Set();
  for (let seed = 1; seed <= 500; seed++) {
    const s = { stats: { m: 50 }, flags: {}, rng: seed };
    const [ch] = applyEffect(p, s, { m: [-2, 2] });
    const d = s.stats.m - 50;
    assert.ok(Number.isInteger(d) && d >= -2 && d <= 2, `delta ${d}`);
    assert.deepEqual(ch ? ch.delta : 0, d);
    seen.add(d);
  }
  assert.deepEqual([...seen].sort((a, b) => a - b), [-2, -1, 0, 1, 2]);
  const s = { stats: { m: 98, other: 1 }, flags: { old: true }, rng: 7 };
  assert.deepEqual(applyEffect(p, s, { m: 10, other: 0, nostat: 5, flag: ['a', 'b'], unflag: 'old' }), [{ key: 'm', delta: 2 }]);
  assert.deepEqual(s.stats, { m: 100, other: 1 });
  assert.deepEqual(s.flags, { a: true, b: true });
});

test('applyEffect: every whole amount in [lo, hi] is equally likely, reversed ranges too', () => {
  const p = { stats: { m: { min: -100, max: 100 } } };
  for (const range of [[1, 3], [3, 1], [-2, 2], [0.5, 2.5]]) {
    const n = {}, s = { stats: { m: 0 }, flags: {}, rng: 11 };
    for (let i = 0; i < 20000; i++) { s.stats.m = 0; applyEffect(p, s, { m: range }); n[s.stats.m] = (n[s.stats.m] ?? 0) + 1; }
    const lo = Math.ceil(Math.min(...range)), hi = Math.floor(Math.max(...range)), k = hi - lo + 1;
    assert.deepEqual(Object.keys(n).map(Number).sort((a, b) => a - b), Array.from({ length: k }, (_, i) => lo + i), `${range}`);
    // the ends used to come up half as often as the values between them
    for (const c of Object.values(n)) assert.ok(Math.abs(c / 20000 - 1 / k) < 0.02, `${range}: ${JSON.stringify(n)}`);
  }
  // still one RNG draw per ranged value
  const a = { stats: { m: 0 }, flags: {}, rng: 5 }, b = { rng: 5 };
  applyEffect(p, a, { m: [1, 6] }); next(b);
  assert.equal(a.rng, b.rng);
  // no whole number inside: stays within the range after rounding
  const s = { stats: { m: 0 }, flags: {}, rng: 3 };
  applyEffect(p, s, { m: [0.2, 0.8] });
  assert.ok(s.stats.m === 0 || s.stats.m === 1);
});

test('rng: next() is seeded, in [0, 1), and pickWeighted respects weights', () => {
  const a = { rng: 42 }, b = { rng: 42 };
  for (let i = 0; i < 1000; i++) { const x = next(a); assert.equal(x, next(b)); assert.ok(x >= 0 && x < 1); }
  const list = [{ id: 'never', weight: 0 }, { id: 'neg', weight: -3 }, { id: 'one', weight: 1 }, { id: 'three', weight: 3 }];
  const n = { never: 0, neg: 0, one: 0, three: 0 }, s = { rng: 9 };
  for (let i = 0; i < 4000; i++) n[pickWeighted(s, list).id]++;
  assert.equal(n.never + n.neg, 0);
  assert.ok(n.three / n.one > 2.5 && n.three / n.one < 3.5, JSON.stringify(n));
  assert.equal(pickWeighted({ rng: 1 }, [{ weight: 0 }, { weight: -1 }]), null);
  assert.equal(pickWeighted({ rng: 1 }, []), null);
});

test('conditions are validated up front: unknown keys, stats, seen ids, malformed turn / flag', () => {
  const p = {
    id: 'cond', turns: 3, perTurn: 1, stats: { m: { initial: 50, min: 0, max: 100 } },
    events: [
      { id: 'a', when: { all: [{ stat: 'm', min: 10 }, { turn: { min: 1, max: 3 } }] }, choices: [{ label: 'x', effect: { flag: 'f' } }] },
      { id: 'b', when: [{ seen: 'a' }, { not: { flag: 'f', eq: false } }], choices: [{ label: 'y', when: { any: [{ flag: 'f' }, { stat: 'm', max: 90 }] } }] },
    ],
    endings: [{ id: 'win', when: { stat: 'm', min: 60 } }, { id: 'fallback' }],
  };
  assert.ok(validatePack(p));
  assert.deepEqual(packWarnings(p), []);
  const withWhen = (where, when) => {
    const q = structuredClone(p);
    if (where === 'event') q.events[1].when = when;
    else if (where === 'choice') q.events[1].choices[0].when = when;
    else q.endings[0].when = when;
    return q;
  };
  const bad = [
    [{ stat: 'mm', min: 1 }, /unknown stat "mm"/],
    [{ stats: 'm' }, /unknown condition/],
    [{ flag: 'f', stat: 'm' }, /one condition per object, got flag \+ stat/],
    [{ stat: 'm', min: '5' }, /min \/ max must be numbers/],
    [{ stat: 'm', minimum: 5 }, /"minimum" does nothing in a stat condition/],
    [{ flag: '' }, /flag must be a flag name/],
    [{ flag: 'f', eq: 'false' }, /eq must be true or false/],
    [{ turn: 3 }, /turn must be \{ "min"/],
    [{ turn: { from: 2 } }, /"from" does nothing in a turn condition/],
    [{ seen: 'nope' }, /seen: unknown event "nope"/],
    [{ all: { stat: 'm' } }, /all must be a list/],
    [{ any: [{ flag: 'f' }, { stat: 'x' }] }, /\.any\[1\]: unknown stat "x"/],
    [{ not: { seen: 'zz' } }, /\.not: seen: unknown event "zz"/],
    [['f'], /\[0\]: condition must be an object/],
  ];
  for (const where of ['event', 'choice', 'ending'])
    for (const [when, re] of bad) assert.throws(() => validatePack(withWhen(where, when)), re, `${where} ${JSON.stringify(when)}`);
  assert.throws(() => validatePack(withWhen('ending', { seen: 'nope' })), /ending win: when: seen: unknown event/);
});

test('choice chance must be 0..1; success / failure without chance is a warning', () => {
  const p = {
    id: 'ch', turns: 1, perTurn: 1, stats: { m: { initial: 5 } },
    events: [{ id: 'e', choices: [{ label: 'a', chance: 0.5, success: { effect: { m: 1 } } }, { label: 'b', chance: 0 }, { label: 'c', chance: 1 }] }],
    endings: [{ id: 'fallback' }],
  };
  assert.ok(validatePack(p));
  assert.deepEqual(packWarnings(p), []);
  for (const chance of [-0.1, 1.5, '0.5', null, NaN, 50]) {
    const q = structuredClone(p);
    q.events[0].choices[0].chance = chance;
    assert.throws(() => validatePack(q), /e: choice 1 chance must be a number from 0 to 1/, JSON.stringify(chance));
  }
  const q = structuredClone(p);
  delete q.events[0].choices[0].chance;
  assert.ok(validatePack(q));
  assert.match(packWarnings(q).join('\n'), /e: choice 1 has success \/ failure but no chance/);
});

test('packWarnings: stat conditions that can never be true, and {stat:…} placeholders with unknown stats', () => {
  const p = {
    id: 'imp', turns: 2, perTurn: 1, stats: { m: { initial: 50, min: 0, max: 100 }, free: { initial: 0 } },
    events: [
      { id: 'e', when: { stat: 'm', min: 100 }, text: { zh: '还剩 {stat:m}', en: '{stat:m} left' },
        choices: [{ label: 'a {stat:free}', when: { stat: 'free', min: 1e9 }, result: 'ok' }] },
    ],
    endings: [{ id: 'low', when: { stat: 'm', max: 0 }, text: 'Turn {turn}: {stat:m}' }, { id: 'fallback' }],
  };
  assert.ok(validatePack(p));
  assert.deepEqual(packWarnings(p), []);
  const q = structuredClone(p);
  q.events[0].when = { all: [{ stat: 'm', min: 200 }, { not: { stat: 'm', min: 60, max: 40 } }] };
  q.events[0].choices[0].when = [{ any: [{ stat: 'm', max: -1 }] }];
  q.endings[0].when = { stat: 'm', min: 101, max: 300 };
  q.events[0].text = { zh: '还剩 {stat:mm}', en: '{stat:mm} left' };
  q.events[0].choices[0].success = { result: 'got {stat:money}' };
  q.events[0].choices[0].chance = 0.5;
  q.endings[0].title = '{stat:m}{stat:energy}';
  assert.ok(validatePack(q));
  const w = packWarnings(q);
  for (const re of [
    /^e: when\.all\[0\]: stat "m" condition can never be true \(min 200 is above the stat's max 100\)$/,
    /^e: when\.all\[1\]\.not: stat "m" condition can never be true \(min 60 > max 40\)$/,
    /^e: choice 1 when\[0\]\.any\[0\]: stat "m" condition can never be true \(max -1 is below the stat's min 0\)$/,
    /^ending low: when: stat "m" condition can never be true \(min 101 is above/,
    /^e: text: \{stat:mm\} is not a stat/,
    /^e: choice 1 success result: \{stat:money\} is not a stat/,
    /^ending low: title: \{stat:energy\} is not a stat/,
  ]) assert.equal(w.filter((x) => re.test(x)).length, 1, `${re}\n${w.join('\n')}`);
  assert.equal(w.length, 7, w.join('\n'));
});

test('packWarnings: {flag:x?yes|no} placeholders count as checks; {flag:x} without ?yes|no is flagged', () => {
  const p = {
    id: 'fp', turns: 2, perTurn: 1, stats: { m: { initial: 5 } },
    events: [
      { id: 'e', text: { zh: '{flag:promoted?升职了|还没}', en: '{flag:promoted?Promoted|Not yet}' },
        choices: [{ label: 'go', effect: { flag: 'promoted' }, result: 'ok' }, { label: 'stay', effect: { flag: 'stayed' } }] },
    ],
    endings: [{ id: 'fallback', text: '{flag:stayed?|You left.}' }],
  };
  assert.ok(validatePack(p));
  assert.deepEqual(packWarnings(p), []);
  const q = structuredClone(p);
  q.events[0].choices[1].result = 'Ghost? {flag:ghost?yes|no}';
  q.endings[0].text = { zh: '{flag:stayed}', en: '{flag:stayed}' };
  q.endings[0].title = '{flag:promoted?yes}';
  const w = packWarnings(q);
  for (const re of [
    /^ending fallback: text: \{flag:stayed\} needs \?yes\|no/,
    /^ending fallback: title: \{flag:promoted\?yes\} needs \?yes\|no/,
    /^flag "ghost" is checked but never set$/,
    /^flag "stayed" is set but never checked$/,
  ]) assert.equal(w.filter((x) => re.test(x)).length, 1, `${re}\n${w.join('\n')}`);
  assert.equal(w.length, 4, w.join('\n'));
});

test('packWarnings: turn conditions that can never be true / outside 1..turns', () => {
  const p = {
    id: 'turn-imp', turns: 5, perTurn: 1, stats: { m: { initial: 5 } },
    events: [
      { id: 'e', when: { turn: { min: 2, max: 4 } },
        choices: [{ label: 'a', when: { turn: { min: 1 } }, result: 'ok' }] },
    ],
    endings: [{ id: 'late', when: { turn: { min: 5 } } }, { id: 'fallback' }],
  };
  assert.ok(validatePack(p));
  assert.deepEqual(packWarnings(p), []);
  const q = structuredClone(p);
  q.events[0].when = { all: [{ turn: { min: 9 } }, { not: { turn: { min: 4, max: 2 } } }] };
  q.events[0].choices[0].when = [{ any: [{ turn: { max: 0 } }] }];
  q.endings[0].when = { turn: { min: 0, max: 3 } }; // overlaps but sticks out below 1
  const soft = structuredClone(p);
  soft.events[0].when = { turn: { min: 2, max: 9 } }; // overlaps but sticks out above T
  assert.ok(validatePack(q));
  assert.ok(validatePack(soft));
  const w = packWarnings(q);
  for (const re of [
    /^e: when\.all\[0\]: turn condition can never be true \(min 9 is above the pack's 5 turns\)$/,
    /^e: when\.all\[1\]\.not: turn condition can never be true \(min 4 > max 2\)$/,
    /^e: choice 1 when\[0\]\.any\[0\]: turn condition can never be true \(max 0 is below 1\)$/,
    /^ending late: when: turn condition goes past 1\.\.5$/,
  ]) assert.equal(w.filter((x) => re.test(x)).length, 1, `${re}\n${w.join('\n')}`);
  assert.equal(w.length, 4, w.join('\n'));
  assert.match(packWarnings(soft).join('\n'), /^e: when: turn condition goes past 1\.\.5$/m);
});

test('packWarnings: fill-style placeholders in pack title / intro / turnLabel', () => {
  const p = {
    id: 'meta', turns: 2, perTurn: 1, stats: { m: { initial: 5 } },
    title: { zh: '月薪模拟', en: 'Paycheck' },
    intro: 'A short run.',
    turnLabel: { zh: '第 {n} 月', en: 'Month {n}' },
    events: [{ id: 'e', text: 'ok {stat:m}', choices: [{ label: 'go', result: 'done' }] }],
    endings: [{ id: 'fallback' }],
  };
  assert.ok(validatePack(p));
  assert.deepEqual(packWarnings(p), []);
  const q = structuredClone(p);
  q.title = { zh: '还剩 {stat:m}', en: '{stat:m} left · {flag:done?yes|no}' };
  q.intro = 'Turn {turn} of {turns}. Ghost {flag:ghost}.';
  q.turnLabel = { zh: '第 {n} 月（{stat:m}）', en: 'Month {n} / {turn}' };
  assert.ok(validatePack(q));
  const w = packWarnings(q);
  for (const re of [
    /^pack title: \{stat:m\} is not filled here \(title\/intro are shown raw\)$/,
    /^pack title: \{flag:done\?yes\|no\} is not filled here \(title\/intro are shown raw\)$/,
    /^pack intro: \{turn\} is not filled here \(title\/intro are shown raw\)$/,
    /^pack intro: \{turns\} is not filled here \(title\/intro are shown raw\)$/,
    /^pack intro: \{flag:ghost\} is not filled here \(title\/intro are shown raw\)$/,
    /^pack turnLabel: \{stat:m\} is not filled here \(only \{n\} becomes the turn number\)$/,
    /^pack turnLabel: \{turn\} is not filled here \(only \{n\} becomes the turn number\)$/,
  ]) assert.equal(w.filter((x) => re.test(x)).length, 1, `${re}\n${w.join('\n')}`);
  // (zh and en differ in placeholders on purpose here; that is translationGaps' business)
  assert.equal(w.filter((x) => !/placeholders \(/.test(x)).length, 7, w.join('\n'));
  // {n} alone in turnLabel must stay quiet
  assert.deepEqual(packWarnings({ ...p, turnLabel: 'Turn {n}' }), []);
});

test('packWarnings: language maps missing a language or with different placeholders', () => {
  const p = {
    id: 'i18n', turns: 2, perTurn: 1,
    stats: { m: { initial: 5, label: { zh: '钱', en: 'Money', ja: 'お金' } } },
    title: { zh: '标题', en: 'Title', ja: 'タイトル' },
    turnLabel: { zh: '第 {n} 月', en: 'Month {n}', ja: '{n} か月目' },
    events: [{ id: 'e', title: 'plain strings are fine', text: { zh: '还剩 {stat:m}', en: '{stat:m} left', ja: '残り {stat:m}' },
      choices: [{ label: { zh: '走', en: 'Go', ja: '行く' }, result: { zh: '{flag:x?是|否}', en: '{flag:x?yes|no}', ja: '{flag:x?はい|いいえ}' }, effect: { flag: 'x' } }] }],
    endings: [{ id: 'won', when: { flag: 'x' }, title: { zh: '完', en: 'End', ja: '終わり' } }, { id: 'fallback' }],
  };
  assert.ok(validatePack(p));
  // translated yes / no words inside {flag:x?…|…} are not a placeholder difference
  assert.deepEqual(packWarnings(p), []);
  const q = structuredClone(p);
  delete q.stats.m.label.ja;
  q.title.ja = '  ';
  q.events[0].text.ja = '残りわずか';
  q.turnLabel.zh = '第几月';
  q.endings[0].title = { en: 'End' };
  assert.ok(validatePack(q));
  assert.deepEqual(packWarnings(q), [
    'pack title: no ja text (the pack uses zh / en / ja elsewhere)',
    'pack turnLabel: zh placeholders (none) differ from en ({n})',
    'stat m: label: no ja text (the pack uses zh / en / ja elsewhere)',
    'e: text: ja placeholders (none) differ from en ({stat:m})',
    'ending won: title: no zh / ja text (the pack uses zh / en / ja elsewhere)',
  ]);
  // a pack with plain strings or a single language has nothing to compare
  assert.deepEqual(packWarnings({ ...q, stats: { m: { initial: 5 } }, title: 'T', turnLabel: 'Turn {n}',
    events: [{ ...q.events[0], text: 'x', choices: [{ label: 'go', effect: { flag: 'x' } }] }], endings: [{ id: 'won', when: { flag: 'x' }, title: { en: 'End' } }, { id: 'fallback' }] }), []);
});

test('a pool of only weight-0 events draws nothing instead of crashing', () => {
  const p = { id: 'w0', turns: 3, perTurn: 2, stats: { a: { initial: 0 } },
    events: [{ id: 'x', weight: 0, choices: [{ text: 'ok' }] }, { id: 'y', weight: 0, once: false, choices: [{ text: 'ok' }] },
      { id: 'f', fixed: 2, choices: [{ text: 'ok' }] }],
    endings: [{ id: 'end' }] };
  const g = createGame(p, { seed: 1 });
  const shown = [];
  while (!g.state.ended) { shown.push(g.current()?.id); if (g.current()) g.choose(0); else break; }
  assert.equal(g.state.ended, true);
  assert.deepEqual(shown, ['f']);
  assert.equal(g.state.ending, 'end');
});

test('validatePack rejects a weight or perTurn that silently misbehaves', () => {
  const base = () => ({ id: 'v', turns: 2, stats: { a: {} }, events: [{ id: 'x', choices: [{ text: 'ok' }] }], endings: [{ id: 'end' }] });
  for (const w of ['2', 'heavy', -1, null, Infinity]) {
    const p = base(); p.events[0].weight = w;
    assert.throws(() => validatePack(p), /x: weight must be a number >= 0/, String(w));
  }
  for (const n of ['2', -1, 1.5]) {
    const p = base(); p.perTurn = n;
    assert.throws(() => validatePack(p), /perTurn must be a whole number >= 0/, String(n));
  }
  const ok = base(); ok.events[0].weight = 0; ok.perTurn = 0; assert.ok(validatePack(ok));
});

test('a first turn with no events moves on instead of leaving the game stuck', () => {
  const p = { id: 'late', turns: 3, perTurnEffect: { a: 1 }, stats: { a: { initial: 0 } },
    events: [{ id: 'x', turns: [2, 3], choices: [{ text: 'ok' }] }], endings: [{ id: 'end' }] };
  const g = createGame(p, { seed: 1 });
  assert.equal(g.current()?.id, 'x');
  assert.equal(g.state.turn, 2);
  assert.equal(g.state.stats.a, 1, 'turn 2 start effect applied once');
  g.choose(0);
  assert.equal(g.state.ended, true);
  // simulate() used to throw "no current event" on such a pack
  assert.deepEqual(simulate(p, strategies.first, 5).endings, { end: 5 });
});

test('turns / fixed that can never match a turn are errors, and packWarnings does not throw on them', () => {
  const tiny = (ev, extra = {}) => ({ id: 't', turns: 3, perTurn: 1, stats: { a: {} }, ...extra,
    events: [ev, { id: 'filler', choices: [{ label: 'ok' }] }], endings: [{ id: 'end' }] });
  const go = [{ label: 'go' }];
  // these used to load and then never show the event
  for (const [ev, re] of [
    [{ id: 'x', turns: 2, choices: go }, /x: turns must be \[from, to\] or \[turn\].*got 2/],
    [{ id: 'x', turns: ['2'], choices: go }, /x: turns must be/],
    [{ id: 'x', turns: [1, 2, 3], choices: go }, /x: turns must be/],
    [{ id: 'x', fixed: '2', choices: go }, /x: fixed must be a whole turn number, got "2"/],
    [{ id: 'x', fixed: 2.5, choices: go }, /x: fixed must be a whole turn number/],
  ]) {
    assert.throws(() => validatePack(tiny(ev)), re);
    assert.doesNotThrow(() => packWarnings(tiny(ev)));
  }
  assert.throws(() => validatePack(tiny({ id: 'x', choices: go }, { turns: 2.5 })), /pack\.turns must be a whole number > 0/);
  // still fine: [n], [n, m], fixed: false, no turns at all
  for (const ev of [{ id: 'x', turns: [2], choices: go }, { id: 'x', turns: [1, 3], choices: go }, { id: 'x', fixed: false, choices: go }, { id: 'x', fixed: 2, choices: go }])
    assert.ok(validatePack(tiny(ev)));
});

test('an immediate ending met by perTurnEffect ends the run before the next turn is shown', () => {
  const p = { id: 'rent', turns: 5, perTurn: 1, stats: { energy: { initial: 3, min: 0, max: 10 } }, perTurnEffect: { energy: -3 },
    events: [{ id: 'a', once: false, choices: [{ effect: { energy: 0 } }, { effect: { energy: 5 } }] }],
    endings: [{ id: 'dead', immediate: true, when: { stat: 'energy', max: 0 } }, { id: 'ok' }] };
  const g = createGame(p, { seed: 1 });
  g.choose(0); // turn 2 starts: energy 3 - 3 = 0
  assert.equal(g.state.ended, true);
  assert.equal(g.state.ending, 'dead');
  assert.equal(g.current(), null);
  assert.equal(g.state.turn, 2);
  assert.equal(g.state.log.length, 1);
  // it used to show turn 2's event, and choosing +5 there escaped the game-over entirely
});

test('validatePack checks stat definitions', () => {
  const mk = (stat) => ({ id: 's', turns: 2, stats: { energy: stat }, events: [{ id: 'a', choices: [{}] }], endings: [{ id: 'end' }] });
  assert.ok(validatePack(mk({ initial: 5, min: 0, max: 10 })));
  assert.ok(validatePack(mk({})));
  assert.throws(() => validatePack(mk({ initial: 50, min: 0, max: 10 })), /stat energy: initial 50 is outside 0\.\.10/);
  assert.throws(() => validatePack(mk({ min: 1, max: 10 })), /initial 0 \(the default\) is outside 1\.\.10/);
  assert.throws(() => validatePack(mk({ initial: '5' })), /stat energy: initial must be a number/);
  assert.throws(() => validatePack(mk({ min: 10, max: 0, initial: 5 })), /min 10 is greater than max 0/);
  assert.throws(() => validatePack(mk(70)), /stat energy: must be an object/);
});

test('a save from before the pack changed is refused instead of loading a stuck game', () => {
  const g = createGame(pack, { seed: 9 });
  g.choose(0);
  const saved = g.save();
  assert.ok(loadGame(pack, saved));
  const renamed = { ...pack, events: pack.events.map((e) => (e.id === g.state.queue[0] ? { ...e, id: e.id + '_v2' } : e)) };
  assert.throws(() => loadGame(renamed, saved), /incompatible save: event .* is not in the pack/);
  const moreStats = { ...pack, stats: { ...pack.stats, luck: { initial: 1 } } };
  assert.throws(() => loadGame(moreStats, saved), /incompatible save: no value for stat luck/);
  const shorter = { ...pack, turns: 1 };
  const s2 = JSON.parse(saved); s2.turn = 2;
  assert.throws(() => loadGame(shorter, JSON.stringify(s2)), /turn 2 is outside 1\.\.1/);
  const empty = JSON.parse(saved); empty.queue = [];
  assert.throws(() => loadGame(pack, JSON.stringify(empty)), /nothing left to play/);
  // a finished run still loads
  while (!g.state.ended) g.choose(0);
  assert.equal(loadGame(pack, g.save()).state.ended, true);
});

test('loadGame refuses malformed saves that used to slip past typeof === object', () => {
  const g = createGame(pack, { seed: 9 });
  g.choose(0);
  const saved = g.save();
  assert.ok(loadGame(pack, saved));
  const withMut = (mut) => { const st = JSON.parse(saved); mut(st); return JSON.stringify(st); };

  // arrays are objects: flags: [] loaded, then a later flag set was dropped by JSON.stringify
  assert.throws(() => loadGame(pack, withMut((st) => { st.flags = []; })), /incompatible save/);
  assert.throws(() => loadGame(pack, withMut((st) => { st.flags = ['met_neighbor']; })), /incompatible save/);
  // JSON 1e999 is Infinity; typeof Infinity === 'number', so it used to load
  assert.throws(() => loadGame(pack, saved.replace(/"energy":-?\d+(\.\d+)?/, '"energy":1e999')), /incompatible save/);
  assert.throws(() => loadGame(pack, saved.replace(/"energy":-?\d+(\.\d+)?/, '"energy":-1e999')), /incompatible save/);
  // entered without a changes array made entered() return undefined and the demo crash on .length
  assert.throws(() => loadGame(pack, withMut((st) => { st.entered = { event: st.queue[0] }; })), /incompatible save/);
  assert.throws(() => loadGame(pack, withMut((st) => { st.entered = { event: st.queue[0], changes: null }; })), /incompatible save/);
  assert.throws(() => loadGame(pack, withMut((st) => { st.entered = { event: st.queue[0], changes: 'nope' }; })), /incompatible save/);
  assert.throws(() => loadGame(pack, withMut((st) => { st.entered = []; })), /incompatible save/);

  // a pack whose only stat is named "0" used to accept stats: [5] as if it were { "0": 5 }
  const numPack = {
    id: 'n', turns: 2, stats: { 0: { initial: 5, min: 0, max: 10 } },
    events: [{ id: 'e', choices: [{ label: 'ok', effect: { 0: 1 } }] }],
    endings: [{ id: 'end' }],
  };
  const ng = createGame(numPack, { seed: 1 });
  assert.ok(loadGame(numPack, ng.save()));
  const asArray = JSON.parse(ng.save()); asArray.stats = [5];
  assert.throws(() => loadGame(numPack, JSON.stringify(asArray)), /incompatible save/);

  // a real onEnter save still loads
  const market = JSON.parse(readFileSync(new URL('../packs/night-market/pack.json', import.meta.url)));
  const rain = createGame(market, { seed: 1 });
  while (rain.current()?.id !== 'rain') rain.choose(0);
  assert.deepEqual(loadGame(market, rain.save()).entered(), rain.entered());
});
