/**
 * Every colour the app draws comes from the skin that is already on screen (see
 * `skin.ts`): one fzf `--color=` line, which this terminal's own fzf runs with.
 * Nothing here is spelled out as a hex, so a light desktop, a dark one, or a
 * skin the user swaps by hand all reach the app without a matching change here.
 *
 * A role the skin does not define stays undefined, and the terminal's own ink is
 * used for it. That is also why no ANSI name is trusted for body text: the light
 * and dark palettes invert each other, so `black` is a pale grey in the light
 * skin and body text drawn with it would vanish.
 */
import { loadSkin, type Skin } from './skin.js';

/** Text roles, one per kind of thing a line can contain. */
export interface LigInk {
  /** Headings, the group name, the section label: the skin's `hl`. */
  accent?: string;
  /** Labels and comments: `info`. */
  dim?: string;
  /** Structural words (keywords, types in the markdown highlighter): `hl`. */
  struct?: string;
  /** Links and literals: `marker`. */
  ref?: string;
  /** A second type ink, for the highlighter's class names: `marker`. */
  type?: string;
  /** The update arrow and the spinner: `spinner`. */
  action?: string;
  /** The brightest text in the skin, for headings: `fg+`. */
  strong?: string;
  /** Plain rows and body text: `fg`, or the terminal's own ink when absent. */
  text?: string;
  /** Text that must sit inside a coloured line without becoming it: `fg`. */
  plain?: string;
}

/** The cursor row, which fzf paints as `fg+` on `bg+`. */
export interface CurrentInk {
  bg?: string;
  fg?: string;
  /** One step quieter than `bg+`, for the mark and the open section: `border`. */
  bar?: string;
}

export interface Theme {
  lig: LigInk;
  current: CurrentInk;
}

/** Maps the fzf keys onto the roles the app draws with. */
export function themeFrom(skin: Skin): Theme {
  return {
    lig: {
      accent: skin.hl,
      dim: skin.info,
      struct: skin.hl,
      ref: skin.marker,
      type: skin.marker,
      action: skin.spinner,
      strong: skin['fg+'],
      text: skin.fg,
      plain: skin.fg,
    },
    current: {
      bg: skin['bg+'],
      fg: skin['fg+'],
      bar: skin.border,
    },
  };
}

/**
 * Set by `cli.tsx` from the variant it detected (`light-paper`, `dark-paper`)
 * before the app module loads, so the skin is chosen before the first frame.
 */
const VARIANT = process.env.SKILLY_VARIANT?.trim() || 'dark-paper';
const THEME = themeFrom(loadSkin(VARIANT));

export const LIG = THEME.lig;
export const CURRENT = THEME.current;

/** `#rrggbb` halves. Only called for skins that are hex. */
function channels(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function isHex(value: string | undefined): value is string {
  return value !== undefined && /^#[0-9a-f]{6}$/i.test(value);
}

/** `weight` 0 keeps `from`, 1 keeps `to`; both must be `#rrggbb`. */
export function blendHex(from: string, to: string, weight: number): string {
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
 *
 * A skin that does not name both inks leaves the bar static: there is nothing to
 * blend towards, and a guessed colour would be the hardcoding this avoids.
 */
export function sectionPulseFrom(current: CurrentInk, phase: number): string | undefined {
  if (!isHex(current.bg) || !isHex(current.bar)) return current.bar;
  return blendHex(current.bg, current.bar, 0.5 - 0.5 * Math.cos(2 * Math.PI * phase));
}

export function sectionPulse(phase: number): string | undefined {
  return sectionPulseFrom(CURRENT, phase);
}
