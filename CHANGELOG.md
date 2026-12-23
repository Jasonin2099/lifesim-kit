# Changelog

## Unreleased

### Fixed
- Demo stat bars used `100 * v / max`, which assumed every stat started at 0 and
  had a positive max. A custom pack with `min: -50, max: 50` drew a negative CSS
  width at the floor; `min: 10, max: 100` started the bar at 10 % instead of empty;
  `max: 0` divided by zero. The fill is now `(v - min) / (max - min)` clamped to
  0..100, still only when `max < 1000`. `first-job` and `night-market` (every
  barred stat is `min: 0`) look the same.
- `loadGame()` accepted some malformed saves that slipped past `typeof … === 'object'`.
  `flags: []` loaded, then `JSON.stringify` dropped flags set later; a pack whose
  only stat was named `"0"` accepted `stats: [5]`; JSON `1e999` became `Infinity`
  and loaded as a stat value; `entered` without a `changes` array made
  `entered()` return `undefined`, and the demo crashed on `.length`. Those saves
  are refused with `incompatible save: …`. Valid saves, including a night-market
  rain `onEnter`, still load. `npm run simulate` is unchanged.
- Simulator bots mis-scored choices. `flag` / `unflag` were added up as amounts, so the
  reckless bot scored any choice that sets a flag as `NaN` and never picked it; a `[lo, hi]`
  range was `NaN` for reckless and a string for the greedy `max-…` bots; greedy ignored the
  `failure` branch and counted the choice's own `effect` on top of `success`, which `choose()`
  never applies. Both bots now score the expected effect the way `choose()` applies it (a
  range counts as its middle). `npm run simulate` changes for the reckless bot in
  `first-job`: it now takes the offer and friend choices (52 % Passed / 48 % Next stop) and no
  longer burns out (its 1 % came from the mis-scoring; median energy 8). `burned_out` is still
  reached, by `max-skill` (10 %). In `night-market` reckless now always ends "Out cold" (was
  69 %, plus 31 % "Market legend") and `max-stock` ends with less fame (median 6, was 19); no
  ending or event becomes unreachable in either pack. The random / first bots are unchanged.
- Ranged effects (`[lo, hi]`) were not uniform: the draw was scaled and rounded, so both ends
  came up half as often as the values between them (`[1, 3]` gave 1 / 2 / 3 about 25 / 50 /
  25 %). Every whole amount in the range is now equally likely. Still one RNG draw per value,
  so seeded runs stay in step; both bundled packs use no ranges, so `npm run simulate` is
  unchanged.
- Stat definitions were not validated. An `initial` outside `min..max` is never clamped, so a
  run started out of range (`initial: 150` on a `0..100` stat); a string `initial` turned the
  stat into text on the first change; `min` above `max` made clamping flip between the two.
  These are `validatePack()` errors now. Both bundled packs pass unchanged.
- `loadGame()` accepted a save made before the pack was edited (same pack id). If an event in
  the saved queue had been renamed or removed, the game loaded with no current event —
  `choose()` threw and the run never ended; a stat added since was missing from the save, so
  effects skipped it and `{stat:…}` showed as written. Such saves are refused with
  `incompatible save: …`. (The demo already fell back to the title screen when rendering
  such a save crashed; now it gets a clear error instead.)
- Immediate endings were not checked after `perTurnEffect`. When the start-of-turn effect
  alone met one (say rent drives `money` to 0), the run went on and showed that turn's events,
  and a choice that raised the stat again skipped the game-over entirely. The run now ends
  right after `perTurnEffect`, before that turn's events are drawn. Both bundled packs only
  add energy per turn, so their runs (and `npm run simulate`) are unchanged.
- An event with `turns: 3` (a number instead of `[3]`), a non-whole `fixed` (`"2"`, `2.5`) or
  a non-whole pack `turns` passed `validatePack()` and then silently never appeared (or ran a
  fractional last turn); `packWarnings()` — and so `npm run simulate` — crashed with
  "is not iterable" on the bare `turns` number. These are `validatePack()` errors now, and
  `packWarnings()` skips a malformed `turns` instead of throwing. Both bundled packs pass
  unchanged.

### Added
- `packWarnings()` checks language maps: once any text in a pack is a
  `{ "zh": …, "en": …, "ja": … }` map, it lists maps that lack one of the pack's languages
  (the demo would silently show `en` there) and languages whose placeholders differ from
  `en` — e.g. a translation that dropped `{stat:money}`. Covers event / choice / ending text,
  stat labels and pack `title` / `intro` / `turnLabel`; `{flag:x?yes|no}` is compared by flag
  only. Both bundled packs: no warnings; simulator behaviour unchanged.
- `packWarnings()` flags fill-style placeholders (`{stat:…}`, `{flag:…}`, `{turn}` /
  `{turns}`) in pack-level `title` / `intro` / `turnLabel`. The demo shows title and intro
  raw (i18n only) and only substitutes `{n}` in `turnLabel`, so those would otherwise sit on
  screen as written. `{n}` in `turnLabel` is not warned. Both bundled packs: no warnings;
  simulator behaviour unchanged.
- `packWarnings()` flags `turn` conditions that can never be true (`min` > `max`, `min` above
  the pack's `turns`, `max` below 1) and soft-warns when a turn range goes past `1..turns`,
  in event / choice / ending `when` (including inside `all` / `any` / `not`), with a path in
  the message. `{ "turn": 3 }` stays a `validatePack()` error. Both bundled packs: no
  warnings; simulator behaviour unchanged.

### Fixed
- A game whose first turn had nothing to show (every event starts on a later turn, or only
  `weight: 0` events are eligible) was stuck from the start: `current()` was `null`, the run
  never ended and `choose()` / `simulate()` threw "no current event". Turn 1 now moves on like
  any other empty turn.
- When only `weight: 0` events were eligible, drawing from the pool crashed with "Cannot read
  properties of null"; they now simply never draw, as documented.
- `validatePack()` rejects an event `weight` that is not a number ≥ 0 (a non-numeric weight
  like `"heavy"` made every draw pick the last eligible event, a negative one was quietly
  treated as 0) and a `perTurn` that is not a whole number ≥ 0. Both bundled packs pass; simulator output unchanged.
- Demo: when the browser blocks site data, reading `localStorage` throws, and the demo
  stayed on "loading…". It now falls back to memory (no resume / remembered language in
  that case). If a pack file can't be fetched, the page says so instead of hanging.
- Demo: the stat changes under a choice's result were inserted as raw HTML, so a stat label
  containing `<` or `&` broke the card (the ending timeline already escaped them). Now escaped.

## 0.2.0 — 2026-11-06

### Changed (behaviour)
- Immediate endings are now also checked right after an event's `onEnter`. If the
  `onEnter` already meets an `immediate` ending, the run ends at once: no choices are shown,
  and the event is logged with `choice: null` (its `entered` changes are kept). Before, the
  player still had to pick a choice in a run that was already over, and the simulator
  counted one extra step. Both bundled packs give identical simulator results
  (`npm run simulate -- --n 2000`), since their `onEnter` effects never reach a game-over.

### Added
- `packWarnings()`: a `{flag:x?yes|no}` text placeholder now counts as checking the flag, so
  a flag that is only shown in text no longer gets a false "set but never checked" warning
  (and a placeholder whose flag is never set gets "checked but never set"). `{flag:…}`
  placeholders without `?yes|no`, which `fill()` leaves on screen as is, are flagged too.
  Both bundled packs: no warnings, simulator output byte-identical.
- `packWarnings()` flags `stat` conditions that can never be true: `min` greater than `max`,
  or a range entirely outside the stat's own `min` / `max` (stats are clamped, so
  `{ "stat": "m", "min": 200 }` on a 0..100 stat never passes). It also flags `{stat:…}`
  placeholders in event / ending / choice text whose stat doesn't exist, which `fill()` leaves
  on screen as is. Both bundled packs: no warnings, simulator output byte-identical.
- Validator: `when` conditions on events, choices and endings are checked when the pack
  loads — unknown condition keys, two kinds in one object, unknown stats, `seen` ids that
  aren't events, `{ "turn": 3 }` (always true before) and non-number `min` / `max`. Before,
  an unknown key threw only when the condition was first reached, and a typo in a stat or
  `seen` id never threw at all. Choice `chance` must be a number from 0 to 1, and
  `packWarnings()` flags `success` / `failure` on a choice without `chance`. Both bundled
  packs pass with no new warnings and identical simulator output.
- Validator: effect values must be a number or a `[lo, hi]` pair of numbers, and `flag` /
  `unflag` must be flag names (in choice effects, `success` / `failure`, `onEnter` and
  `perTurnEffect`). Before, `"3"` or `[5]` loaded fine and then turned the stat into a
  string or `NaN`. `perTurnEffect` stats are now checked for typos too. `packWarnings()`
  flags reversed ranges like `[5, 1]`. Both bundled packs pass with no new warnings.
- Unit tests for `applyEffect` ranges / clamping / flags and the seeded RNG + `pickWeighted`.
- `onEnterChance` (0..1) on events: the `onEnter` applies only on a seeded roll below that
  chance. Validated (must be 0..1) with warnings for `0` and for a chance without `onEnter`;
  the simulator prints the chance next to the pack's nominal change.
- Simulator report of how often each `onEnter` fired and its real (clamped) change.
- Simulator prints the average number of steps (choices) per ending (`steps` in `--json`).
