import { LIG } from './theme.js';

export interface Span {
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
}

const HASH_LANGS = new Set([
  'py', 'python', 'sh', 'bash', 'zsh', 'shell', 'console', 'yaml', 'yml', 'toml',
  'rb', 'ruby', 'ini', 'conf', 'dockerfile', 'makefile', 'make', 'r', 'pl', 'perl', 'env',
]);

const SLASH_LANGS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'json', 'jsonc', 'json5', 'java', 'c', 'h',
  'cpp', 'hpp', 'cc', 'cs', 'go', 'rust', 'rs', 'swift', 'kt', 'kotlin', 'php', 'scala',
  'dart', 'css', 'scss', 'less', 'groovy', 'proto', 'graphql', 'gql',
]);

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do',
  'await', 'async', 'import', 'from', 'export', 'default', 'type', 'interface', 'class',
  'extends', 'implements', 'new', 'throw', 'try', 'catch', 'finally', 'switch', 'case',
  'break', 'continue', 'enum', 'namespace', 'declare', 'readonly', 'public', 'private',
  'protected', 'static', 'abstract', 'satisfies', 'as', 'keyof', 'typeof', 'instanceof',
  'in', 'of', 'not', 'and', 'or', 'is', 'with', 'yield', 'lambda', 'def', 'elif', 'pass',
  'raise', 'except', 'global', 'assert', 'del', 'match', 'struct', 'impl', 'fn', 'pub',
  'mut', 'use', 'mod', 'trait', 'where', 'loop', 'unsafe', 'func', 'defer', 'chan',
  'package', 'go', 'select', 'range', 'echo', 'then', 'fi', 'esac', 'done', 'local',
  'true', 'false', 'null', 'undefined', 'none', 'None', 'True', 'False', 'nil', 'this',
  'self', 'super', 'void', 'never', 'any', 'unknown', 'string', 'number', 'boolean',
]);

interface Piece {
  text: string;
  color?: string;
  bold?: boolean;
}

function commentStyle(lang: string | null): { hash: boolean; slash: boolean; block: boolean } {
  const key = (lang ?? '').toLowerCase();
  if (key === '') return { hash: true, slash: true, block: true };
  if (HASH_LANGS.has(key)) return { hash: true, slash: false, block: false };
  if (SLASH_LANGS.has(key)) return { hash: false, slash: true, block: true };
  return { hash: true, slash: true, block: true };
}

/** Colour one line of code with LiG's roles. Unknown languages fall back to a guess. */
export function highlight(code: string, lang: string | null): Span[] {
  const style = commentStyle(lang);
  const spans: Span[] = [];
  let plain = '';
  let index = 0;

  const flush = (): void => {
    if (plain.length === 0) return;
    spans.push({ text: plain });
    plain = '';
  };

  while (index < code.length) {
    const rest = code.slice(index);
    const piece = matchPiece(rest, style, code, index);
    if (!piece) {
      plain += rest[0] ?? '';
      index += 1;
      continue;
    }
    flush();
    spans.push({ text: piece.text, color: piece.color, bold: piece.bold });
    index += piece.text.length;
  }
  flush();
  return spans;
}

function matchPiece(
  rest: string,
  style: { hash: boolean; slash: boolean; block: boolean },
  code: string,
  index: number,
): Piece | null {
  if (style.slash && rest.startsWith('//')) return { text: lineEnd(rest), color: LIG.dim };
  if (style.block && rest.startsWith('/*')) return { text: blockComment(rest), color: LIG.dim };
  if (style.hash && rest.startsWith('#')) {
    const prev = index === 0 ? '' : (code[index - 1] ?? '');
    if (prev === '' || /\s|[;({,]/.test(prev)) return { text: lineEnd(rest), color: LIG.dim };
  }

  const quote = rest[0];
  if (quote === '"' || quote === "'" || quote === '`') {
    const end = stringEnd(rest);
    if (end > 0) return { text: rest.slice(0, end), color: LIG.dim };
  }

  const number = /^(?:0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i.exec(rest);
  if (number) return { text: number[0], color: LIG.ref };

  const word = /^[A-Za-z_$][\w$]*/.exec(rest);
  if (word) return classifyWord(word[0], code.slice(index + word[0].length));

  const punct = /^[^\w\s]+/.exec(rest);
  if (punct && !/^[A-Za-z]/.test(punct[0])) {
    const known = /^(?:=>|===|!==|==|!=|<=|>=|&&|\|\||\?\?|\?\.|\.\.\.)/.exec(rest);
    return { text: known ? known[0] : (punct[0][0] ?? ''), color: LIG.dim };
  }
  return null;
}

function classifyWord(word: string, after: string): Piece {
  if (KEYWORDS.has(word)) {
    const isLiteral = /^(?:true|false|null|undefined|none|None|True|False|nil)$/.test(word);
    return { text: word, color: isLiteral ? LIG.ref : LIG.struct };
  }
  if (/^[A-Z][A-Z0-9_]{1,}$/.test(word)) return { text: word, color: LIG.ref };
  const next = after.trimStart();
  if (next.startsWith('(')) return { text: word, color: LIG.action };
  if (/^[A-Z]/.test(word)) return { text: word, color: LIG.type };
  return { text: word };
}

function lineEnd(rest: string): string {
  const end = rest.indexOf('\n');
  return end < 0 ? rest : rest.slice(0, end);
}

function blockComment(rest: string): string {
  const end = rest.indexOf('*/');
  return end < 0 ? rest : rest.slice(0, end + 2);
}

function stringEnd(rest: string): number {
  const quote = rest[0];
  for (let i = 1; i < rest.length; i += 1) {
    const char = rest[i];
    if (char === '\\') {
      i += 1;
      continue;
    }
    if (char === quote) return i + 1;
    if (char === '\n') return i;
  }
  return 0;
}
