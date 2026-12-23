import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { statBarWidth } from '../demo/bar.js';

// The demo has no DOM tests; this guards the one thing that once broke it completely:
// touching localStorage outside try/catch (it throws when the browser blocks site data).
test('demo only touches localStorage inside try/catch', () => {
  const src = readFileSync(new URL('../demo/app.js', import.meta.url), 'utf8');
  const lines = src.split('\n').filter((l) => /localStorage\./.test(l));
  assert.ok(lines.length > 0);
  for (const l of lines) assert.match(l, /try \{.*localStorage\..*\} catch/, l.trim());
});

test('stat bars scale from min..max and stay in 0..100', () => {
  const src = readFileSync(new URL('../demo/app.js', import.meta.url), 'utf8');
  assert.match(src, /statBarWidth/);
  // first-job / night-market: min 0, max 60 or 100 — same as 100 * v / max
  assert.equal(statBarWidth(70, { min: 0, max: 100 }), 70);
  assert.equal(statBarWidth(0, { min: 0, max: 100 }), 0);
  assert.equal(statBarWidth(100, { min: 0, max: 100 }), 100);
  assert.equal(statBarWidth(20, { min: 0, max: 60 }), (100 * 20) / 60);
  // money uses max 99999, so the demo still draws no bar
  assert.equal(statBarWidth(200, { min: 0, max: 99999 }), null);
  assert.equal(statBarWidth(5, { min: 0 }), null);
  // min < 0: 0 is the middle of -50..50, not an empty bar; -50 used to be width:-100%
  assert.equal(statBarWidth(-50, { min: -50, max: 50 }), 0);
  assert.equal(statBarWidth(0, { min: -50, max: 50 }), 50);
  assert.equal(statBarWidth(50, { min: -50, max: 50 }), 100);
  // min > 0: the bar starts empty at min, not at 0
  assert.equal(statBarWidth(10, { min: 10, max: 100 }), 0);
  assert.equal(statBarWidth(55, { min: 10, max: 100 }), 50);
  assert.equal(statBarWidth(100, { min: 10, max: 100 }), 100);
  // max <= 0: dividing by max used to yield ±Infinity / a negative width
  assert.equal(statBarWidth(-100, { min: -100, max: 0 }), 0);
  assert.equal(statBarWidth(-50, { min: -100, max: 0 }), 50);
  assert.equal(statBarWidth(0, { min: -100, max: 0 }), 100);
  assert.equal(statBarWidth(0, { min: 0, max: 0 }), null);
  // values outside the range clamp; missing min still means 0
  assert.equal(statBarWidth(-10, { min: 0, max: 100 }), 0);
  assert.equal(statBarWidth(150, { min: 0, max: 100 }), 100);
  assert.equal(statBarWidth(25, { max: 50 }), 50);
});

test('bundled packs keep the same 0..max bar widths', () => {
  for (const id of ['first-job', 'night-market']) {
    const pack = JSON.parse(readFileSync(new URL(`../packs/${id}/pack.json`, import.meta.url), 'utf8'));
    for (const [k, d] of Object.entries(pack.stats)) {
      for (const v of [d.min ?? 0, d.initial ?? 0, d.max ?? 0, 0, 50]) {
        const old = d.max < 1000 ? (100 * v) / d.max : null;
        assert.equal(statBarWidth(v, d), old, `${id}.${k} at ${v}`);
      }
    }
  }
});
