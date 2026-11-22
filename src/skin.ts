/**
 * The colours the app draws with come from the skin that is already on screen:
 * one fzf `--color=` line, the same one this terminal's fzf runs with. Nothing
 * here carries a hex of its own, so switching the desktop appearance switches the
 * app with it, and no ANSI name has to be trusted across a light and a dark
 * palette (LiG inverts them: `black` is a pale grey in the light skin).
 *
 * Overrides, in order: `SKILLY_SKIN` holding either a path or the `--color=…`
 * string itself, then the fzf theme file for the variant in use. Missing keys
 * stay missing, and a role without a colour is drawn in the terminal's own ink.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** The fzf keys this app has a use for. */
export const SKIN_KEYS = [
  'fg',
  'fg+',
  'bg',
  'bg+',
  'hl',
  'hl+',
  'info',
  'marker',
  'spinner',
  'border',
] as const;

export type SkinKey = (typeof SKIN_KEYS)[number];
export type Skin = Partial<Record<SkinKey, string>>;

const KNOWN = new Set<string>(SKIN_KEYS);
const VALUE = /^(#[0-9a-f]{3,8}|[a-zA-Z]+|\d{1,3})$/i;

/**
 * Reads a `--color=` line, or the bare `fg:#000,hl:green` body of one. Unknown
 * fzf keys are dropped rather than carried around, and anything that is not a
 * colour value (a `dark`/`light` flag, a stray word) is ignored.
 */
export function parseSkin(text: string): Skin {
  const body = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(',')
    .replace(/^.*--color[= ]/, '')
    .replace(/^[=,\s]+/, '');
  const skin: Skin = {};
  for (const part of body.split(',')) {
    // fzf writes `key:value`; the `--color=` prefix is already gone.
    const at = part.indexOf(':');
    if (at < 0) continue;
    const key = part.slice(0, at).trim().replace(/^--/, '');
    const value = part.slice(at + 1).trim();
    if (!KNOWN.has(key) || !VALUE.test(value)) continue;
    skin[key as SkinKey] = value;
  }
  return skin;
}

/** `$XDG_CONFIG_HOME/fzf/themes/lig-<variant>.fzfrc`, the skin LiG exports. */
export function skinPath(variant: string, env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config');
  return join(base, 'fzf', 'themes', `lig-${variant}.fzfrc`);
}

function readFile(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The skin for `variant`, or an empty one. An explicit `SKILLY_SKIN` may be the
 * colour string or a path; then the variant's fzf file; then the variant without
 * its `-paper` suffix, which is how the older LiG skins are named.
 */
export function loadSkin(variant: string, env: NodeJS.ProcessEnv = process.env): Skin {
  const explicit = env.SKILLY_SKIN?.trim();
  if (explicit) {
    const inline = explicit.includes('=') ? explicit : readFile(isAbsolute(explicit) ? explicit : resolve(explicit));
    if (inline) return parseSkin(inline);
  }
  for (const name of [variant, variant.replace(/-paper$/, '')]) {
    const text = readFile(skinPath(name, env));
    if (text) return parseSkin(text);
  }
  return {};
}
