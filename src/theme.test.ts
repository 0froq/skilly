import assert from 'node:assert/strict';
import test from 'node:test';
import { blendHex, sectionPulseFrom, themeFrom } from './theme.js';

const SKIN = {
  fg: '#b9b7b2',
  'fg+': '#f4f2ec',
  bg: '#111113',
  'bg+': '#272622',
  hl: '#73c07f',
  info: '#9a9893',
  marker: '#95a4f6',
  spinner: '#e6964f',
  border: '#2f2e2a',
};

const value = (hex: string): number => Number.parseInt(hex.slice(1), 16);

test('every role comes from the skin, and an absent key stays absent', () => {
  const theme = themeFrom(SKIN);
  assert.equal(theme.lig.text, SKIN.fg);
  assert.equal(theme.lig.strong, SKIN['fg+']);
  assert.equal(theme.lig.accent, SKIN.hl);
  assert.equal(theme.lig.dim, SKIN.info);
  assert.equal(theme.lig.action, SKIN.spinner);
  assert.equal(theme.current.bg, SKIN['bg+']);
  assert.equal(theme.current.fg, SKIN['fg+']);
  assert.equal(theme.current.bar, SKIN.border);

  const bare = themeFrom({ fg: '#000000' });
  assert.equal(bare.lig.text, '#000000');
  assert.equal(bare.lig.accent, undefined, 'no colour is still a colour to draw with');
  assert.equal(bare.current.bg, undefined);
});

test('the section bar breathes between the row background and the bar ink', () => {
  const current = { bg: '#272622', fg: '#f4f2ec', bar: '#2f2e2a' };
  const faint = sectionPulseFrom(current, 0);
  const full = sectionPulseFrom(current, 0.5);
  assert.match(faint ?? '', /^#[0-9a-f]{6}$/);
  assert.equal(faint, '#272622', 'the bottom of the breath is the background itself');
  assert.equal(full, '#2f2e2a', 'the top is the bar ink, unchanged');
  assert.ok(value(full ?? '') > value(faint ?? ''), 'the middle of the breath is brighter');
  assert.equal(sectionPulseFrom(current, 0), sectionPulseFrom(current, 1), 'one breath loops cleanly');
});

test('a skin without both inks leaves the bar still instead of guessing', () => {
  assert.equal(sectionPulseFrom({ bar: 'red' }, 0.5), 'red', 'no background to blend towards');
  assert.equal(sectionPulseFrom({}, 0.5), undefined, 'nothing to draw with, so nothing is drawn');
  assert.equal(sectionPulseFrom({ bg: '#272622' }, 0.5), undefined);
});

test('blending keeps the ends and walks between them', () => {
  assert.equal(blendHex('#000000', '#ffffff', 0), '#000000');
  assert.equal(blendHex('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(blendHex('#000000', '#ffffff', 0.5), '#808080');
});
