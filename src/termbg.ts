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

/** Explicit env override wins, then the terminal, then `COLORFGBG`, then dark. */
export async function detectTheme(options: QueryOptions = {}): Promise<TerminalBackground> {
  const asked = await queryBackgroundColor(options);
  return asked ?? parseColorFgBg(process.env.COLORFGBG) ?? 'dark';
}
