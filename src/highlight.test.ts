import assert from 'node:assert/strict';
import test from 'node:test';
import { highlight } from './highlight.js';
import { LIG } from './theme.js';

const flat = (spans: ReturnType<typeof highlight>): Array<[string, string | undefined]> =>
  spans.filter((span) => span.text.trim().length > 0).map((span) => [span.text, span.color]);

test('keywords, strings, numbers and comments take LiG roles', () => {
  const spans = highlight('const x = "hi" // note', 'ts');
  const pieces = flat(spans);
  assert.deepEqual(pieces[0], ['const', LIG.struct]);
  assert.ok(pieces.some(([text, color]) => text === '"hi"' && color === LIG.dim));
  assert.ok(pieces.some(([text, color]) => text === '// note' && color === LIG.dim));
});

test('a call is action coloured, a bare type is not', () => {
  const call = flat(highlight('parse(input)', 'ts'));
  assert.deepEqual(call[0], ['parse', LIG.action]);
  const type = flat(highlight('let p: Parser', 'ts'));
  assert.ok(type.some(([text, color]) => text === 'Parser' && color === LIG.type));
});

test('numbers and literals are references', () => {
  const pieces = flat(highlight('let n = 42', 'ts'));
  assert.ok(pieces.some(([text, color]) => text === '42' && color === LIG.ref));
  const bool = flat(highlight('flag = true', 'ts'));
  assert.ok(bool.some(([text, color]) => text === 'true' && color === LIG.ref));
});

test('hash comments only apply to hash languages', () => {
  const python = flat(highlight('# note', 'py'));
  assert.deepEqual(python, [['# note', LIG.dim]]);
  const typescript = flat(highlight('# note', 'ts'));
  assert.equal(typescript.length > 1, true);
});

test('plain text stays unstyled', () => {
  assert.deepEqual(flat(highlight('hello world', null)), [['hello', undefined], ['world', undefined]]);
});
