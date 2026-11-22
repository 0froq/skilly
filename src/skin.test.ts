import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSkin, skinPath } from './skin.js';

test('a fzf colour line becomes the roles the app draws with', () => {
  const skin = parseSkin(
    '--color=dark,fg:#b9b7b2,fg+:#f4f2ec,bg:#111113,bg+:#272622,hl:green,pointer:#f4f2ec',
  );
  assert.equal(skin.fg, '#b9b7b2');
  assert.equal(skin['fg+'], '#f4f2ec');
  assert.equal(skin['bg+'], '#272622');
  assert.equal(skin.hl, 'green', 'the terminal palette is as valid as a hex');
  assert.equal(skin.border, undefined);
  assert.equal((skin as Record<string, unknown>).pointer, undefined, 'keys we do not use are dropped');
});

test('the bare body, wrapped lines and junk all read the same', () => {
  const body = parseSkin('fg:#000,hl:#111\n');
  assert.deepEqual(body, { fg: '#000', hl: '#111' });
  assert.deepEqual(parseSkin('--color = fg:#000'), { fg: '#000' });
  assert.deepEqual(parseSkin('light'), {}, 'a flag is not a colour');
  assert.deepEqual(parseSkin('fg:not a colour'), {}, 'a value with spaces is not a colour');
  assert.deepEqual(parseSkin('fg:#000,fg:#fff'), { fg: '#fff' }, 'the last word wins');
  assert.deepEqual(parseSkin(''), {});
});

test('the skin file is named after the variant', () => {
  const path = skinPath('light-paper', { XDG_CONFIG_HOME: '/cfg' });
  assert.equal(path, '/cfg/fzf/themes/lig-light-paper.fzfrc');
});
