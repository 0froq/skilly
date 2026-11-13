import assert from 'node:assert/strict';
import test from 'node:test';
import { sectionPulse } from './theme.js';

const value = (hex: string): number => Number.parseInt(hex.slice(1), 16);

test('the section bar breathes between the quiet bar ink and the cursor ink', () => {
  const quiet = sectionPulse(0);
  const bright = sectionPulse(0.5);
  assert.match(quiet, /^#[0-9a-f]{6}$/, 'the phase comes back as a colour');
  assert.notEqual(quiet, bright);
  assert.ok(value(bright) > value(quiet), 'the middle of the breath is brighter');
  assert.equal(sectionPulse(0), sectionPulse(1), 'one breath loops cleanly');
});
