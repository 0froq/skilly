import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
/**
 * Which side of the fence the terminal background sits on.
 *
 * The TUI paints a full-width band behind the cursor row, so it has to know
 * whether to sit darker or lighter than the page. Terminals answer an OSC 11
 * query with their background colour; `COLORFGBG` is the older, weaker hint.
 */
export type TerminalBackground = 'light' | 'dark';

const LUMINANCE_THRESHOLD = 0.5;

/** `ESC ] 11 ; rgb:RRRR/GGGG/BBBB BEL` (or ST), as terminals reply. */
const REPLY = /\u001b\]11;rgb:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})(?:\u0007|\u001b\\)/i;

function channel(hex: string): number {
  const max = 16 ** hex.length - 1;
  return parseInt(hex, 16) / max;
}

/** Rec. 709 luminance on the gamma-encoded values, which is enough for a yes/no. */
export function brightness(rgb: { r: number; g: number; b: number }): number {
  return 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
}

/** Parse an OSC 11 reply. Anything unrecognised returns null, never a guess. */
export function parseOsc11(reply: string): TerminalBackground | null {
  const match = REPLY.exec(reply);
  if (!match) return null;
  const [, r, g, b] = match;
  if (r === undefined || g === undefined || b === undefined) return null;
  const value = brightness({ r: channel(r), g: channel(g), b: channel(b) });
  return value > LUMINANCE_THRESHOLD ? 'light' : 'dark';
}

/**
 * `COLORFGBG` is `fg;bg` in palette indexes. Indexes 0-6 and 8 are dark, white
 * and the bright half are light. Cheap, and only consulted when the query fails.
 */
export function parseColorFgBg(value: string | undefined): TerminalBackground | null {
  if (!value) return null;
  const bgText = value.split(';').pop()?.trim();
  if (!bgText || !/^\d+$/.test(bgText)) return null;
  const bg = Number(bgText);
  if (bg > 15) return null;
  return bg === 7 || bg >= 9 ? 'light' : 'dark';
}

/** The slice of a terminal stream the query needs, so a test can pass a fake. */
type DataListener = (chunk: Buffer | string) => void;

export interface TtyLike {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?: (mode: boolean) => void;
  on(event: 'data', listener: DataListener): void;
  off(event: 'data', listener: DataListener): void;
  resume(): void;
}

interface QueryOptions {
  stdin?: TtyLike;
  stdout?: { isTTY?: boolean; write(chunk: string): boolean };
  timeoutMs?: number;
}

/**
 * Ask the terminal for its background colour. Returns null when it stays
 * silent, so the caller keeps whatever default it already had.
 */
export async function queryBackgroundColor(options: QueryOptions = {}): Promise<TerminalBackground | null> {
  const stdin: TtyLike = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const timeoutMs = options.timeoutMs ?? 200;
  if (!stdin.isTTY || !stdout.isTTY) return null;

  const raw = stdin.isRaw === true;
  if (!raw) stdin.setRawMode?.(true);
  stdin.resume();
  let seen = '';
  try {
    return await new Promise<TerminalBackground | null>((resolve) => {
      const finish = (value: TerminalBackground | null): void => {
        clearTimeout(timer);
        stdin.off('data', onData);
        resolve(value);
      };
      const onData = (chunk: Buffer | string): void => {
        seen += chunk.toString();
        const parsed = parseOsc11(seen);
        if (parsed) finish(parsed);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      stdin.on('data', onData);
      stdout.write('\u001b]11;?\u0007');
    });
  } finally {
    // Never pause the stream here: Ink treats a paused stdin as closed input and
    // exits the app. Restoring cooked mode is enough to hand the terminal over.
    if (!raw) stdin.setRawMode?.(false);
  }
}

/** `~/.local/state/lig/variant`, written by the shell hook on every prompt. */
export function variantFile(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_STATE_HOME?.trim() || join(homedir(), '.local', 'state');
  return join(base, 'lig', 'variant');
}

/**
 * The variant as the shell last recorded it. A long lived process (`App` start,
 * a pane, a terminal that inherited its environment an hour ago) keeps the
 * environment it started with, so the file is the live answer while the variable
 * is only the one from launch.
 */
export async function readVariantName(path: string): Promise<string | null> {
  try {
    const name = (await readFile(path, 'utf8')).trim();
    return parseLigVariant(name) ? name : null;
  } catch {
    return null;
  }
}

export async function readVariantFile(path: string): Promise<TerminalBackground | null> {
  const name = await readVariantName(path);
  return name === null ? null : parseLigVariant(name);
}

interface DetectOptions extends QueryOptions {
  /** Overrides the state file, for tests and for a caller that knows better. */
  variantPath?: string;
  /** Injected so the macOS fallback can be tested without a Mac. */
  appearance?: () => Promise<TerminalBackground | null>;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

const run = promisify(execFile);

/**
 * The desktop's appearance, which the terminal usually follows. `defaults` exits
 * non-zero when the key is absent, and a Mac with no `AppleInterfaceStyle` set is
 * in light mode, so that failure is an answer rather than a miss.
 */
export async function macAppearance(): Promise<TerminalBackground | null> {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await run('defaults', ['read', '-g', 'AppleInterfaceStyle'], { timeout: 1500 });
    return stdout.trim() === 'Dark' ? 'dark' : 'light';
  } catch (error) {
    const code = (error as { code?: number }).code;
    return code === 1 ? 'light' : null;
  }
}

/**
 * LiG writes the live variant into the shell (`light-paper`, `dark-paper`), and
 * it is the only source that describes the skin rather than one renderer's idea
 * of it: inside a multiplexer, OSC 11 answers for the multiplexer's chrome, which
 * can be a different theme than the panes drawn over the terminal.
 */
export function parseLigVariant(value: string | undefined): TerminalBackground | null {
  if (!value) return null;
  const variant = value.trim().toLowerCase();
  if (variant.startsWith('light')) return 'light';
  if (variant.startsWith('dark')) return 'dark';
  return null;
}

/**
 * Explicit env override wins, then LiG's variant, then the terminal, then
 * `COLORFGBG`, then the desktop appearance, then dark. The last two steps cover
 * a terminal that never answers OSC 11 at all: falling straight to dark paints a
 * black band on a light page.
 */
export async function detectTheme(options: DetectOptions = {}): Promise<TerminalBackground> {
  const env = options.env ?? process.env;
  const fromFile = await readVariantFile(options.variantPath ?? variantFile(env));
  if (fromFile) return fromFile;
  const fromLig = parseLigVariant(env.LIG_VARIANT);
  if (fromLig) return fromLig;
  const asked = await queryBackgroundColor(options);
  if (asked) return asked;
  const fromEnv = parseColorFgBg(env.COLORFGBG);
  if (fromEnv) return fromEnv;
  if (options.platform && options.platform !== 'darwin') return 'dark';
  const appearance = options.appearance ?? macAppearance;
  return (await appearance()) ?? 'dark';
}
