// Placeholders inside event, choice, result and ending text.
//   "Savings: {stat:money}"   "Month {turn} of {turns}"   "{flag:promoted?Yes|No}"
// Unknown placeholders are left as they are, so a typo shows up on screen instead of vanishing.
export function fill(text, state, pack) {
  if (typeof text !== 'string') return text;
  return text.replace(/\{(stat|flag):([\w-]+)(?:\?([^|}]*)\|([^}]*))?\}|\{(turns?)\}/g, (m, kind, key, yes, no, t) => {
    if (t) return String(t === 'turn' ? state.turn : pack.turns);
    // `in` / truthy lookup walked Object.prototype, so `{stat:toString}` printed the native
    // function and `{flag:constructor?yes|no}` always picked `yes`.
    if (kind === 'stat') return Object.hasOwn(state.stats, key) ? String(state.stats[key]) : m;
    if (yes === undefined) return m;
    return Object.hasOwn(state.flags, key) && state.flags[key] ? yes : no;
  });
}
