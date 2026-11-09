import { marked } from 'marked';
import type { Token, Tokens } from 'marked';
import { highlight, type Span } from './highlight.js';
import { LIG } from './theme.js';

export type MdLine = Span[];

interface Cell {
  ch: string;
  w: number;
  space: boolean;
  color?: string;
  bold?: boolean;
  italic?: boolean;
}

/** Render markdown to styled lines that already fit `width` columns. */
export function renderMarkdown(source: string, width: number): MdLine[] {
  const limit = Math.max(8, width);
  const out: MdLine[] = [];
  for (const token of marked.lexer(source)) {
    block(token, limit, out);
  }
  while (out.length > 0 && out[out.length - 1]!.length === 0) out.pop();
  return out;
}

function block(token: Token, width: number, out: MdLine[]): void {
  switch (token.type) {
    case 'space':
      blank(out);
      return;
    case 'heading':
      out.push(...wrap(inline(token.text), width, { color: LIG.strong, bold: true }));
      return;
    case 'paragraph':
    case 'text':
      out.push(...wrap(inline(token.text), width));
      return;
    case 'code': {
      blank(out);
      const lang = (token.lang ?? '').split(/\s+/)[0] ?? '';
      for (const line of token.text.split('\n')) {
        out.push(clipSpans(highlight(line, lang || null), width));
      }
      blank(out);
      return;
    }
    case 'blockquote': {
      blank(out);
      for (const line of wrap(inline(token.text), width - 2)) {
        out.push([{ text: '│ ', color: LIG.dim }, ...line]);
      }
      blank(out);
      return;
    }
    case 'list': {
      let number = token.start;
      for (const item of token.items) {
        const bullet = item.task ? (item.checked ? '[x] ' : '[ ] ') : token.ordered ? `${number}. ` : '• ';
        number += 1;
        const head = wrap(inline(item.text), width - bullet.length);
        out.push(...prefix(head, bullet, bullet.length));
        for (const nested of item.tokens) {
          if (nested.type !== 'list') continue;
          for (const inner of nested.items) {
            const innerHead = wrap(inline(inner.text), width - bullet.length - 2);
            out.push(...prefix(innerHead, '  • ', bullet.length + 2));
          }
        }
      }
      return;
    }
    case 'hr':
      out.push([{ text: '─'.repeat(width), color: LIG.dim }]);
      return;
    case 'table': {
      const rows: Tokens.TableCell[][] = [token.header, ...token.rows];
      for (const row of rows) {
        const text = row.map((cell: Tokens.TableCell) => cell.text).join('  ');
        out.push(...wrap(inline(text), width, row === token.header ? { bold: true } : {}));
      }
      return;
    }
    case 'html':
      out.push(...wrap(inline(stripTags(token.text)), width));
      return;
    default:
      if ('text' in token && typeof token.text === 'string') {
        out.push(...wrap(inline(token.text), width));
      }
  }
}

function blank(out: MdLine[]): void {
  if (out.length === 0) return;
  if (out[out.length - 1]!.length === 0) return;
  out.push([]);
}

function stripTags(text: string): string {
  return text.replace(/<[^>]*>/g, '');
}

const INLINE = /(`+[^`]+`+)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\n]+\*)|(_[^_\n]+_)|(\[[^\]]*\]\([^)]*\))/g;

/** Split one paragraph of markdown into styled spans. */
export function inline(text: string): Span[] {
  const spans: Span[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) spans.push({ text: text.slice(last, index) });
    const piece = match[0];
    last = index + piece.length;
    if (piece.startsWith('`')) spans.push({ text: piece.replace(/^`+|`+$/g, ''), color: LIG.ref });
    else if (piece.startsWith('**') || piece.startsWith('__')) {
      spans.push({ text: piece.slice(2, -2), bold: true });
    } else if (piece.startsWith('[')) {
      const label = /\[([^\]]*)\]/.exec(piece)?.[1] ?? piece;
      const url = /\(([^)]*)\)/.exec(piece)?.[1] ?? '';
      spans.push({ text: url && url !== label ? `${label} (${url})` : label, color: LIG.ref });
    } else {
      spans.push({ text: piece.slice(1, -1), italic: true });
    }
  }
  if (last < text.length) spans.push({ text: text.slice(last) });
  return spans;
}

interface WrapStyle {
  color?: string;
  bold?: boolean;
}

function wrap(spans: Span[], width: number, style: WrapStyle = {}): MdLine[] {
  const limit = Math.max(8, width);
  const cells = applyStyle(toCells(spans), style);
  const lines = layout(cells, limit);
  return lines.map(toSpans).filter((line, index, all) => !(line.length === 0 && index < all.length - 1));
}

function applyStyle(cells: Cell[], style: WrapStyle): Cell[] {
  if (!style.color && !style.bold) return cells;
  return cells.map((cell) =>
    cell.space
      ? cell
      : { ...cell, color: style.color ?? cell.color, bold: style.bold ?? cell.bold },
  );
}

function toCells(spans: Span[]): Cell[] {
  const cells: Cell[] = [];
  for (const span of spans) {
    for (const ch of span.text) {
      if (/\s/.test(ch)) {
        // Source line breaks inside a paragraph collapse into one space.
        if (cells.length === 0 || cells[cells.length - 1]!.space) continue;
        cells.push({ ch: ' ', w: 1, space: true, color: span.color, bold: span.bold, italic: span.italic });
        continue;
      }
      cells.push({
        ch,
        w: charWidth(ch),
        space: false,
        color: span.color,
        bold: span.bold,
        italic: span.italic,
      });
    }
  }
  return cells;
}

function layout(cells: Cell[], width: number): Cell[][] {
  const lines: Cell[][] = [];
  let line: Cell[] = [];
  let used = 0;
  let lastSpace = -1;
  for (const cell of cells) {
    if (used + cell.w > width && line.length > 0) {
      if (cell.space) {
        lines.push(line);
        line = [];
        used = 0;
        lastSpace = -1;
        continue;
      }
      const breakAt = lastSpace > 0 ? lastSpace : line.length;
      const rest = line.slice(breakAt + (lastSpace > 0 ? 1 : 0));
      lines.push(line.slice(0, breakAt));
      line = rest;
      used = sumWidth(rest);
      lastSpace = -1;
    }
    line.push(cell);
    used += cell.w;
    if (cell.space) lastSpace = line.length - 1;
  }
  lines.push(line);
  return lines;
}

function sumWidth(cells: Cell[]): number {
  return cells.reduce((total, cell) => total + cell.w, 0);
}

function toSpans(line: Cell[]): Span[] {
  const trimmed = trimEnd(line);
  const spans: Span[] = [];
  for (const cell of trimmed) {
    const previous = spans[spans.length - 1];
    if (previous && previous.color === cell.color && previous.bold === cell.bold && previous.italic === cell.italic) {
      previous.text += cell.ch;
      continue;
    }
    spans.push({ text: cell.ch, color: cell.color, bold: cell.bold, italic: cell.italic });
  }
  return spans;
}

function trimEnd(cells: Cell[]): Cell[] {
  let end = cells.length;
  while (end > 0 && cells[end - 1]!.space) end -= 1;
  return cells.slice(0, end);
}

function prefix(lines: MdLine[], head: string, indent: number): MdLine[] {
  return lines.map((line, index) =>
    index === 0
      ? [{ text: head, color: LIG.dim }, ...line]
      : [{ text: ' '.repeat(indent) }, ...line],
  );
}

function clipSpans(spans: Span[], width: number): Span[] {
  const cells = toCells(spans);
  if (sumWidth(cells) <= width) return spans;
  const kept: Span[] = [];
  let used = 0;
  for (const cell of cells) {
    if (used + cell.w > width - 1) break;
    used += cell.w;
    const previous = kept[kept.length - 1];
    if (previous && previous.color === cell.color && previous.bold === cell.bold) previous.text += cell.ch;
    else kept.push({ text: cell.ch, color: cell.color, bold: cell.bold, italic: cell.italic });
  }
  kept.push({ text: '…', color: LIG.dim });
  return kept;
}

/** Display width of one code point. CJK and emoji take two columns. */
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

/** Display width of a plain string. */
export function displayWidth(text: string): number {
  let total = 0;
  for (const char of text) total += charWidth(char);
  return total;
}
