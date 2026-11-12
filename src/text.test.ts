import assert from 'node:assert/strict';
import test from 'node:test';
import { clipEnd, clipStart, displayWidth, lastLine, padTo, stripNpmNoise, wrapText } from './text.js';

test('npm warn and notice lines are hidden from the scan log', () => {
  const noisy = [
    'npm warn Unknown env config "npm-globalconfig". This will stop working in the next major version of npm.',
    'npm warn Unknown env config "verify-deps-before-run".',
    'npm notice New major version of npm available!',
    '↑ alpha has an update',
    '[{"name":"keep-me"}]',
  ].join('\n');
  const cleaned = stripNpmNoise(noisy);
  assert.equal(cleaned.includes('npm warn'), false);
  assert.equal(cleaned.includes('npm notice'), false);
  assert.match(cleaned, /↑ alpha has an update/);
  assert.match(cleaned, /keep-me/);
});

test('an emoji paints two cells, so padding counts cells not code units', () => {
  assert.equal(displayWidth('🌿'), 2);
  assert.equal(displayWidth('🔒'), 2);
  assert.equal(displayWidth('~/code/app 🔒'), 13);
  const padded = padTo(' ~/code/app 🔒', 20);
  assert.equal(displayWidth(padded), 20);
  assert.equal(padded.length, 20);
});

test('padding a project header ends the background on the same column as a global one', () => {
  assert.equal(displayWidth(padTo(' global', 24)), displayWidth(padTo(' ~/code/app 🔒', 24)));
});

test('clip measures cells, so wide characters do not overflow', () => {
  assert.equal(displayWidth(clipEnd('技能技能技能', 5)), 5);
  assert.equal(clipEnd('技能技能技能', 5), '技能…');
  assert.equal(displayWidth(clipEnd('alpha beta', 6)), 6);
  assert.equal(clipStart('技能技能技能', 5), '…技能');
});

test('the last line skips trailing blanks and colour, so a running command shows where it is', () => {
  assert.equal(lastLine('one\ntwo\n\n  \n'), 'two');
  assert.equal(lastLine('\x1b[32mresolved 3 packages\x1b[0m\n'), 'resolved 3 packages');
  assert.equal(lastLine(''), '');
  assert.equal(lastLine('   \n\n'), '');
});

test('a long description wraps at spaces, or mid-word when it has none', () => {
  assert.deepEqual(wrapText('the quick brown fox', 10), ['the quick', 'brown fox']);
  assert.deepEqual(wrapText('abcdefghijkl', 5), ['abcde', 'fghij', 'kl']);
  assert.deepEqual(wrapText('中文中文中文', 4), ['中文', '中文', '中文']);
  assert.deepEqual(wrapText('a\n\nb', 10), ['a', '', 'b']);
  assert.deepEqual(wrapText('fits', 10), ['fits']);
});
