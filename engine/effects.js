// Every state change goes through applyEffect so clamping happens in one place.
//   { energy: -5, money: 300, flag: 'x', unflag: 'y' }
import { next } from './rng.js';

export function clamp(pack, key, v) {
  const d = pack.stats && Object.hasOwn(pack.stats, key) ? pack.stats[key] : undefined;
  return d ? Math.max(d.min ?? -Infinity, Math.min(d.max ?? Infinity, Math.round(v))) : v;
}

// `flags[name] = true` cannot store `__proto__` (that assignment hits the prototype setter).
function setFlag(flags, name) {
  Object.defineProperty(flags, name, { value: true, enumerable: true, writable: true, configurable: true });
}

// [lo, hi] means "a random whole amount in this range", every value equally likely (a reversed
// range counts the same). One RNG draw either way, so the seeded sequence stays the same.
// Rounding a scaled draw instead gave the two ends half the chance of the values between them.
function ranged(state, [a, b]) {
  const lo = Math.min(a, b), hi = Math.max(a, b), r = next(state);
  const first = Math.ceil(lo), last = Math.floor(hi);
  if (last < first) return lo + r * (hi - lo); // no whole number inside (e.g. [0.2, 0.8]); the clamp rounds it
  return first + Math.floor(r * (last - first + 1));
}

export function applyEffect(pack, state, effect = {}) {
  const changes = [];
  for (const [k, raw] of Object.entries(effect)) {
    if (!Object.hasOwn(state.stats, k)) continue;
    const v = Array.isArray(raw) ? ranged(state, raw) : raw;
    const before = state.stats[k];
    state.stats[k] = clamp(pack, k, before + v);
    if (state.stats[k] !== before) changes.push({ key: k, delta: state.stats[k] - before });
  }
  for (const f of [].concat(effect.flag ?? [])) setFlag(state.flags, f);
  for (const f of [].concat(effect.unflag ?? [])) delete state.flags[f];
  return changes;
}
