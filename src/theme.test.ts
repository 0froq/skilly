import assert from 'node:assert/strict';
import test from 'node:test';
import { CURRENT, sectionPulse } from './theme.js';

const value = (hex: string): number => Number.parseInt(hex.slice(1), 16);

test('the section bar breathes between the background and the selection ink', () => {
  const faint = sectionPulse(0);
  const full = sectionPulse(0.5);
  assert.match(faint, /^#[0-9a-f]{6}$/, 'the phase comes back as a colour');
  assert.equal(faint, CURRENT.bg, 'the bottom of the breath is the row background');
  assert.equal(full, CURRENT.bar, 'the top of the breath is the selection ink itself');
  assert.ok(value(faint) < value(full), 'the bottom of the breath is fainter');
  assert.equal(sectionPulse(0), sectionPulse(1), 'one breath loops cleanly');
});
