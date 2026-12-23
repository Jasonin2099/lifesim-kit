// CSS width (%) for a stat bar, or null when the demo should show the number only.
// min defaults to 0. A bar is drawn only when max is below 1000 and above min, so
// first-job / night-market (min 0, max 60 or 100) stay 100 * v / max, and money
// (max 99999) still has no bar. Custom ranges such as -50..50 or max 0 used to
// produce a negative width or divide by zero.
export function statBarWidth(v, d) {
  const lo = d.min ?? 0;
  if (d.max === undefined || !(d.max < 1000) || !(d.max > lo)) return null;
  return Math.min(100, Math.max(0, (100 * (v - lo)) / (d.max - lo)));
}
