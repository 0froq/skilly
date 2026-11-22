/**
 * LiG's terminal skin (lig.froq.me), which is what this terminal's Ghostty
 * theme and fzf `--color` already run. Most roles map onto ANSI names, so a
 * terminal on LiG resolves them to the exact skin colours. `action` has no ANSI
 * slot, so it carries the hex LiG uses for its spinner.
 *
 * The cursor row is hex, not an ANSI name, because LiG keeps the colour it
 * highlights with outside the 16- and 256-colour palettes: it is
 * `selection-background` in the Ghostty theme (#272622 dark, #e4e2dc light) and
 * `bg+` in fzf, the same pair. `bar` is one step quieter, LiG's border colour,
 * for the space mark and the open section.
 *
 * `plain` is LiG's foreground, for text that has to sit inside a green line
 * without becoming green (the global lock mark). `text` is one step brighter
 * than that, because `blackBright` is the grey a row turns when a declaration
 * never landed, and next to the terminal's own foreground it was hard to tell
 * the two apart.
 */
import type { TerminalBackground } from './termbg.js';

const DARK = {
  lig: {
    accent: 'green',
    dim: 'blackBright',
    struct: 'green',
    ref: 'blue',
    type: 'blueBright',
    action: '#e6964f',
    strong: 'whiteBright',
    text: 'whiteBright',
    plain: '#b9b7b2',
  },
  current: { bg: '#272622', fg: '#f4f2ec', bar: '#2f2e2a' },
} as const;

const LIGHT = {
  lig: {
    accent: 'green',
    dim: 'blackBright',
    struct: 'green',
    ref: 'blue',
    type: 'blue',
    action: '#cc7200',
    strong: 'whiteBright',
    // No ink at all: the terminal's own foreground is the only colour that stays
    // right on every light theme. ANSI black is palette 0, and a light LiG skin
    // maps that to a near-background grey, which read as invisible text.
    text: undefined,
    plain: '#5f5d59',
  },
  current: { bg: '#e4e2dc', fg: '#2f2e2a', bar: '#cccac5' },
} as const;

/**
 * Set by `cli.tsx` from `detectTheme()` (or `SKILLY_THEME`) before the app loads.
 * The cursor row is LiG's `fg+` on `bg+`, the pair fzf paints its current line
 * with, plus the bold fzf gives `fg+` (`--bold` defaults to true). fzf paints
 * `pointer` in that same ink, so the row's left bar uses it too, and `bar` is
 * left for the quieter mark (`space`, the open section).
 */
const THEME: TerminalBackground = process.env.SKILLY_THEME === 'light' ? 'light' : 'dark';

export const LIG = THEME === 'light' ? LIGHT.lig : DARK.lig;
export const CURRENT = THEME === 'light' ? LIGHT.current : DARK.current;

/** `#rrggbb` halves. Kept local: the two roles blended below are both hex. */
function channels(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

/** `weight` 0 keeps `from`, 1 keeps `to`; both must be `#rrggbb`. */
function blendHex(from: string, to: string, weight: number): string {
  const [fromRed, fromGreen, fromBlue] = channels(from);
  const [toRed, toGreen, toBlue] = channels(to);
  const blend = (start: number, end: number): number => Math.round(start + (end - start) * weight);
  const hex = [blend(fromRed, toRed), blend(fromGreen, toGreen), blend(fromBlue, toBlue)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
  return `#${hex}`;
}

/**
 * The section bar, breathing between the row background and the selection ink,
 * so a directory whose rows the cursor is about to act on reads differently from
 * a row the user marked by hand. The bottom of the breath is the background
 * itself, which is as close to transparent as a character cell gets: there is no
 * alpha channel behind a glyph. `phase` runs 0..1 over one breath.
 */
export function sectionPulse(phase: number): string {
  const alpha = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
  return blendHex(CURRENT.bg, CURRENT.bar, alpha);
}
