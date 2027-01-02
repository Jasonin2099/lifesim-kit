import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../engine/conditions.js';
import { applyEffect, clamp } from '../engine/effects.js';
import { fill } from '../engine/text.js';
import { createGame, loadGame } from '../engine/game.js';

// Object.prototype keys (`toString`, `constructor`, `__proto__`, …) are valid flag / stat
// names, but lookups used to walk the prototype: an unset flag read as true, `{stat:toString}`
// printed a native function, and an unknown `toString` effect wrote NaN onto the state.
const PROTO = ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__'];

const blank = () => ({ turn: 1, stats: { money: 10 }, flags: {}, seen: [] });

test('flag conditions ignore Object.prototype and stay false until the flag is set', () => {
  const s = blank();
  for (const name of PROTO) {
    assert.equal(check(s, { flag: name }), false, name);
    assert.equal(check(s, { flag: name, eq: false }), true, `${name} eq:false`);
  }
  assert.equal(check(s, { flag: 'money' }), false);
  s.flags.promoted = true;
  assert.equal(check(s, { flag: 'promoted' }), true);
});

test('stat conditions and fill() only read own stats', () => {
  const s = blank();
  const pack = { stats: { money: { min: 0, max: 100 } }, turns: 3 };
  for (const name of PROTO) {
    assert.equal(check(s, { stat: name, min: 0 }), false, name);
    assert.equal(fill(`{stat:${name}}`, s, pack), `{stat:${name}}`);
    assert.equal(fill(`{flag:${name}?yes|no}`, s, pack), 'no');
  }
  assert.equal(fill('{stat:money} {flag:promoted?yes|no}', s, pack), '10 no');
});

test('applyEffect ignores inherited keys and can set / clear prototype-named flags', () => {
  const pack = { stats: { money: { min: 0, max: 100 } } };
  const s = { stats: { money: 10 }, flags: {}, rng: 1 };
  assert.deepEqual(applyEffect(pack, s, { toString: 5, constructor: 1, money: 2 }), [{ key: 'money', delta: 2 }]);
  assert.deepEqual(s.stats, { money: 12 });
  assert.equal(clamp(pack, 'toString', 3.2), 3.2);

  for (const name of ['constructor', 'toString', '__proto__']) {
    applyEffect(pack, s, { flag: name });
    assert.equal(Object.hasOwn(s.flags, name), true, `set ${name}`);
    assert.equal(s.flags[name], true);
    assert.equal(check({ ...blank(), flags: s.flags }, { flag: name }), true, `check ${name}`);
    applyEffect(pack, s, { unflag: name });
    assert.equal(Object.hasOwn(s.flags, name), false, `clear ${name}`);
    assert.equal(check({ ...blank(), flags: s.flags }, { flag: name }), false, `cleared ${name}`);
  }
  assert.equal(Object.getPrototypeOf(s.flags), Object.prototype);
});

test('a pack stat or flag named toString / constructor still works in a real run', () => {
  const pack = {
    id: 'proto', turns: 2, perTurn: 1,
    stats: { toString: { initial: 3, min: 0, max: 10 } },
    events: [
      { id: 'set', fixed: 1, text: '{stat:toString} {flag:constructor?yes|no}',
        choices: [{ label: 'go', effect: { toString: 2, flag: 'constructor' } }] },
      { id: 'need', fixed: 2, when: { flag: 'constructor' },
        choices: [{ label: 'ok', when: { stat: 'toString', min: 5 } }] },
    ],
    endings: [
      { id: 'won', when: [{ flag: 'constructor' }, { stat: 'toString', min: 5 }] },
      { id: 'nope' },
    ],
  };
  const g = createGame(pack, { seed: 1 });
  assert.equal(fill(g.current().text, g.state, pack), '3 no');
  assert.equal(check(g.state, { flag: 'constructor' }), false);
  g.choose(0);
  assert.equal(g.current().id, 'need');
  assert.deepEqual(g.choices().map((c) => c.label), ['ok']);
  const loaded = loadGame(pack, g.save());
  assert.equal(loaded.state.stats.toString, 5);
  assert.equal(loaded.state.flags.constructor, true);
  g.choose(0);
  loaded.choose(0);
  assert.equal(g.state.ending, 'won');
  assert.deepEqual(g.state, loaded.state);
});

test('an ending gated on an unset constructor / toString flag does not fire', () => {
  const pack = {
    id: 'gate', turns: 1, perTurn: 1, stats: { m: { initial: 1 } },
    events: [{ id: 'e', choices: [{ label: 'ok' }] }],
    endings: [{ id: 'bad', when: { flag: 'constructor' } }, { id: 'also', when: { flag: 'toString' } }, { id: 'ok' }],
  };
  const g = createGame(pack, { seed: 1 });
  g.choose(0);
  assert.equal(g.state.ending, 'ok');
});

test('__proto__ flag survives save / load', () => {
  const pack = {
    id: 'pp', turns: 1, perTurn: 1, stats: { m: { initial: 1 } },
    events: [{ id: 'e', choices: [{ label: 'set', effect: { flag: '__proto__' } }] }],
    endings: [{ id: 'yes', when: { flag: '__proto__' } }, { id: 'no' }],
  };
  const g = createGame(pack, { seed: 1 });
  g.choose(0);
  assert.equal(g.state.ending, 'yes');
  assert.equal(Object.hasOwn(g.state.flags, '__proto__'), true);
  const loaded = loadGame(pack, g.save());
  assert.equal(loaded.state.ending, 'yes');
  assert.equal(check(loaded.state, { flag: '__proto__' }), true);
});
