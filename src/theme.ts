/**
 * LiG syntax roles (lig.froq.me) mapped onto the terminal's 16 ANSI colors.
 *
 * The palette is LiG's own variant, so a terminal already running LiG renders
 * these names with the exact theme colors. Only `action` has no ANSI slot:
 * LiG uses #e6964f, which sits between yellow and red.
 *
 * Light terminals flip two roles: `strong` has to be the darkest ink to read at
 * all, and the cursor band has to sit *lighter* than the page, not darker.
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
  },
  current: { bg: 'ansi256(236)', fg: 'ansi256(254)', bar: 'ansi256(236)' },
} as const;

const LIGHT = {
  lig: {
    accent: 'green',
    dim: 'blackBright',
    struct: 'green',
    ref: 'blue',
    type: 'blue',
    action: '#c2410c',
    strong: 'black',
  },
  current: { bg: 'ansi256(251)', fg: 'ansi256(237)', bar: 'ansi256(245)' },
} as const;

/** Set by `cli.tsx` from `detectTheme()` (or `SKILLY_THEME`) before the app loads. */
const THEME: TerminalBackground = process.env.SKILLY_THEME === 'light' ? 'light' : 'dark';

/**
 * fzf's current-line pair, so the active row reads like fzf's: 236 on 254 for a
 * dark terminal, 251 on 237 for a light one. `bar` is the dim left bar that
 * marks a row as marked or inside the open section.
 */
export const LIG = THEME === 'light' ? LIGHT.lig : DARK.lig;
export const CURRENT = THEME === 'light' ? LIGHT.current : DARK.current;
