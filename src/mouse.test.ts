import assert from 'node:assert/strict';
import test from 'node:test';
import { MOUSE_REPORT, onPane, parseWheel } from './mouse.js';

test('a wheel report carries one notch and where it happened', () => {
  assert.deepEqual(parseWheel('\x1b[<64;12;7M'), [{ direction: -1, column: 12, row: 7 }]);
  assert.deepEqual(parseWheel('\x1b[<65;12;7M'), [{ direction: 1, column: 12, row: 7 }]);
});

test('a held modifier does not turn a wheel into a click', () => {
  // Shift (4), alt (8) and ctrl (16) are added to the button number.
  assert.equal(parseWheel('\x1b[<68;1;1M')[0]?.direction, -1);
  assert.equal(parseWheel('\x1b[<93;1;1M')[0]?.direction, 1);
  assert.deepEqual(parseWheel('\x1b[<0;1;1M'), [], 'a left click is not a scroll');
  assert.deepEqual(parseWheel('\x1b[<64;1;1m'), [], 'a release is not a scroll');
});

test('several notches and the keys around them land in one chunk', () => {
  const wheels = parseWheel('j\x1b[<65;3;4M\x1b[<65;3;4Mk');
  assert.equal(wheels.length, 2);
  assert.deepEqual(
    wheels.map((wheel) => wheel.direction),
    [1, 1],
  );
});

test('a pane answers only for the cells it covers', () => {
  const pane = { top: 3, bottom: 20, left: 43, right: 120 };
  assert.equal(onPane(pane, { direction: 1, column: 60, row: 10 }), true);
  assert.equal(onPane(pane, { direction: 1, column: 42, row: 10 }), false, 'the list is to the left');
  assert.equal(onPane(pane, { direction: 1, column: 60, row: 2 }), false, 'the header is above');
});

test('a whole report is recognisable so it never reaches a text field', () => {
  assert.equal(MOUSE_REPORT.test('\x1b[<64;12;7M'), true);
  assert.equal(MOUSE_REPORT.test('[<64;12;7M'), true, 'Ink strips the escape before handing it over');
  assert.equal(MOUSE_REPORT.test('j'), false);
});
