import { homedir } from 'node:os';
import { sep } from 'node:path';

export function stripAnsi(value: string): string {
  return value
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, '');
}

export function shortenPath(fullPath: string, home = homedir()): string {
  if (fullPath === home) return '~';
  const prefix = home.endsWith(sep) ? home : home + sep;
  if (fullPath.startsWith(prefix)) return `~${sep}${fullPath.slice(prefix.length)}`;
  return fullPath;
}

/** Cells one code point takes. Combining marks take none, CJK and emoji take two. */
export function charWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code === 0) return 0;
  if (code >= 0x300 && code <= 0x36f) return 0;
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1f64f) ||
    (code >= 0x1f900 && code <= 0x1f9ff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

/** Cells a string occupies. A padlock is one code point but two cells. */
export function displayWidth(text: string): number {
  let total = 0;
  for (const char of text) total += charWidth(char);
  return total;
}

/** Pads to `width` cells, so a background painted over it ends on the same column. */
export function padTo(text: string, width: number): string {
  const pad = width - displayWidth(text);
  return pad > 0 ? text + ' '.repeat(pad) : text;
}

/**
 * Breaks text into lines that fit `width` cells, at spaces where it can and
 * mid-word where it must. A description that runs past the pane is read in full
 * instead of being clipped with an ellipsis.
 */
export function wrapText(text: string, width: number): string[] {
  const limit = Math.max(1, width);
  const rows: string[] = [];
  for (const source of stripAnsi(text).split('\n')) {
    let rest = source.trim();
    while (displayWidth(rest) > limit) {
      let head = '';
      let used = 0;
      for (const char of rest) {
        const next = charWidth(char);
        if (used + next > limit) break;
        head += char;
        used += next;
      }
      const space = head.lastIndexOf(' ');
      const cut = space > 0 ? space : head.length;
      rows.push(rest.slice(0, cut).trimEnd());
      rest = rest.slice(cut).trimStart();
    }
    rows.push(rest);
  }
  return rows;
}

export function clipEnd(text: string, max: number): string {
  if (max <= 0) return '';
  if (displayWidth(text) <= max) return text;
  if (max === 1) return '…';
  let out = '';
  let width = 0;
  for (const char of text) {
    const next = charWidth(char);
    if (width + next > max - 1) break;
    out += char;
    width += next;
  }
  return `${out}…`;
}

export function clipStart(text: string, max: number): string {
  if (max <= 0) return '';
  if (displayWidth(text) <= max) return text;
  if (max === 1) return '…';
  const chars = [...text];
  let out = '';
  let width = 0;
  for (let index = chars.length - 1; index >= 0; index -= 1) {
    const char = chars[index]!;
    const next = charWidth(char);
    if (width + next > max - 1) break;
    out = char + out;
    width += next;
  }
  return `…${out}`;
}

export function appendLog(current: string, chunk: string, max = 20_000): string {
  const next = current + chunk;
  if (next.length <= max) return next;
  return next.slice(next.length - max);
}

export function tailLines(text: string, maxLines: number): string[] {
  const cleaned = stripAnsi(text).replace(/\r/g, '\n');
  const lines = cleaned.split('\n');
  if (maxLines <= 0) return [];
  return lines.slice(Math.max(0, lines.length - maxLines));
}

export function firstLine(text: string): string {
  const line = stripAnsi(text).split('\n').find((item) => item.trim().length > 0);
  return line?.trim() ?? '';
}

/** The last line with something on it, so a running command can show where it is. */
export function lastLine(text: string): string {
  const lines = stripAnsi(text).split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = (lines[index] ?? '').trim();
    if (line.length > 0) return line;
  }
  return '';
}

export function isNpmNoiseLine(line: string): boolean {
  const plain = stripAnsi(line).trim();
  return /^npm (?:warn|notice)\b/i.test(plain);
}

export function stripNpmNoise(text: string): string {
  return text
    .split('\n')
    .filter((line) => !isNpmNoiseLine(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}
