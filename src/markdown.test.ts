import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMarkdown, type MdLine } from './markdown.js';
import { displayWidth } from './text.js';
import { LIG } from './theme.js';

const flat = (lines: MdLine[]): string[] => lines.map((line) => line.map((span) => span.text).join(''));

test('long words break at the pane edge instead of overflowing', () => {
  const lines = flat(renderMarkdown('a'.repeat(40), 10));
  assert.ok(lines.length >= 4);
  for (const line of lines) assert.ok(displayWidth(line) <= 10, line);
});

test('paragraphs wrap on spaces and keep every word', () => {
  const source = 'one two three four five six seven eight nine ten';
  const lines = flat(renderMarkdown(source, 16));
  for (const line of lines) assert.ok(displayWidth(line) <= 16, line);
  assert.equal(lines.join(' ').replace(/\s+/g, ' ').trim(), source);
});

test('CJK text takes two columns per character', () => {
  const lines = flat(renderMarkdown('中文中文中文', 10));
  assert.deepEqual(lines, ['中文中文中', '文']);
});

test('headings drop the hashes and stay bold', () => {
  const lines = renderMarkdown('# Setup', 40);
  assert.equal(lines[0]?.[0]?.text, 'Setup');
  assert.equal(lines[0]?.[0]?.bold, true);
  assert.equal(lines[0]?.[0]?.color, LIG.strong);
});

test('fenced code is highlighted and never wrapped', () => {
  const lines = renderMarkdown('```ts\nconst value = make(2)\n```', 30);
  assert.equal(flat([lines[0]!])[0], 'const value = make(2)');
  const code = lines[0]!;
  assert.equal(code[0]?.color, LIG.struct);
  assert.ok(code.some((span) => span.color === LIG.action));
});

test('list items get a bullet and a hanging indent', () => {
  const lines = flat(renderMarkdown('- alpha beta gamma delta\n- second', 12));
  assert.equal(lines[0], '• alpha beta');
  assert.equal(lines[1], '  gamma');
  assert.equal(lines[2], '  delta');
  assert.equal(lines[3], '• second');
});

test('inline code, bold and links become styled spans', () => {
  const line = renderMarkdown('use `pnpm` for **all** of it, see [docs](https://x.dev)', 80)[0]!;
  assert.ok(line.some((span) => span.text === 'pnpm' && span.color === LIG.ref));
  assert.ok(line.some((span) => span.text === 'all' && span.bold === true));
  assert.ok(line.some((span) => span.text.includes('docs (https://x.dev)')));
});

test('empty input renders nothing', () => {
  assert.deepEqual(renderMarkdown('   \n\n', 40), []);
});
