import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  detectTheme,
  parseColorFgBg,
  parseLigVariant,
  parseOsc11,
  queryBackgroundColor,
  readVariantFile,
} from './termbg.js';
import type { TtyLike } from './termbg.js';

test('an OSC 11 reply decides light or dark from its luminance', () => {
  // The cream page our own site uses, and the grey a dark theme answers with.
  assert.equal(parseOsc11('\u001b]11;rgb:f4f4/f2f2/ecec\u0007'), 'light');
  assert.equal(parseOsc11('\u001b]11;rgb:ffff/ffff/ffff\u001b\\'), 'light');
  assert.equal(parseOsc11('\u001b]11;rgb:3030/3030/3030\u0007'), 'dark');
  // 8-bit channels, and the reply buried in other output.
  assert.equal(parseOsc11('noise\u001b]11;rgb:00/00/00\u0007more'), 'dark');
  assert.equal(parseOsc11('nothing here'), null);
  assert.equal(parseOsc11('\u001b]11;?\u0007'), null);
});

test('COLORFGBG answers only when it is in palette range', () => {
  assert.equal(parseColorFgBg('15;0'), 'dark');
  assert.equal(parseColorFgBg('0;15'), 'light');
  assert.equal(parseColorFgBg('0;7'), 'light');
  assert.equal(parseColorFgBg('0;8'), 'dark');
  assert.equal(parseColorFgBg('0;default'), null);
  assert.equal(parseColorFgBg('0;200'), null);
  assert.equal(parseColorFgBg(undefined), null);
});

function fakeTty(reply: string | null): TtyLike & { written: string[]; rawMode: boolean[] } {
  const listeners: Array<(chunk: Buffer | string) => void> = [];
  const state = {
    written: [] as string[],
    rawMode: [] as boolean[],
    isTTY: true,
    isRaw: false,
    setRawMode(mode: boolean) {
      state.isRaw = mode;
      state.rawMode.push(mode);
    },
    on(_event: 'data', listener: (chunk: Buffer | string) => void) {
      listeners.push(listener);
      if (reply !== null) setTimeout(() => listeners.forEach((fn) => fn(reply)), 1);
    },
    off(_event: 'data', listener: (chunk: Buffer | string) => void) {
      const at = listeners.indexOf(listener);
      if (at >= 0) listeners.splice(at, 1);
    },
    resume() {},
  };
  return state;
}

test('the query writes OSC 11 and reads the reply', async () => {
  const stdin = fakeTty('\u001b]11;rgb:0000/0000/0000\u0007');
  const answer = await queryBackgroundColor({
    stdin,
    stdout: { isTTY: true, write: (chunk: string) => stdin.written.push(chunk) > 0 },
    timeoutMs: 50,
  });
  assert.equal(answer, 'dark');
  assert.deepEqual(stdin.written, ['\u001b]11;?\u0007']);
  // Raw mode goes back to cooked so Ink can install its own, and the stream is
  // left flowing: pausing it makes Ink treat stdin as closed and exit.
  assert.deepEqual(stdin.rawMode, [true, false]);
  assert.equal(stdin.isRaw, false);
});

test('a silent terminal yields null instead of hanging', async () => {
  const stdin = fakeTty(null);
  const answer = await queryBackgroundColor({
    stdin,
    stdout: { isTTY: true, write: () => true },
    timeoutMs: 20,
  });
  assert.equal(answer, null);
  assert.equal(stdin.isRaw, false);
});

async function detect(options: {
  reply?: string | null;
  colorFgBg?: string;
  appearance?: string | null;
  platform?: NodeJS.Platform;
}): Promise<string> {
  const stdin = fakeTty(options.reply === undefined ? null : options.reply);
  return detectTheme({
    stdin,
    stdout: { isTTY: true, write: () => true },
    timeoutMs: 20,
    env: options.colorFgBg === undefined ? {} : { COLORFGBG: options.colorFgBg },
    // The machine's own variant file must not decide a unit test.
    variantPath: join(tmpdir(), 'skilly-absent-variant'),
    platform: options.platform ?? 'darwin',
    appearance: async () => (options.appearance ?? null) as 'light' | 'dark' | null,
  });
}

test('a terminal that never answers still follows the desktop', async () => {
  // The case that painted a black band on a light page: no OSC 11 reply and no
  // COLORFGBG, because the pane sits inside a multiplexer.
  assert.equal(await detect({ appearance: 'light' }), 'light');
  assert.equal(await detect({ appearance: 'dark' }), 'dark');
  assert.equal(await detect({}), 'dark', 'no answer anywhere falls back to dark');
});

test('the terminal outranks COLORFGBG, which outranks the desktop', async () => {
  assert.equal(await detect({ reply: '\u001b]11;rgb:ffff/ffff/ffff\u0007', colorFgBg: '15;0' }), 'light');
  assert.equal(await detect({ colorFgBg: '0;15', appearance: 'dark' }), 'light');
  assert.equal(await detect({ colorFgBg: '15;0', appearance: 'light' }), 'dark');
  assert.equal(await detect({ appearance: 'light', platform: 'linux' }), 'dark', 'not a Mac, not a desktop ask');
});

test('LiG names the variant it put on screen', () => {
  assert.equal(parseLigVariant('light-paper'), 'light');
  assert.equal(parseLigVariant('DARK'), 'dark');
  assert.equal(parseLigVariant(' dark-paper '), 'dark');
  assert.equal(parseLigVariant(''), null);
  assert.equal(parseLigVariant(undefined), null);
  assert.equal(parseLigVariant('paper'), null);
});

test('a multiplexer answering for its own chrome does not outrank the skin', async () => {
  // Zellij runs dark chrome over a light Ghostty, and answers OSC 11 with the
  // chrome. The shell's LIG_VARIANT is the one that describes the panes.
  const stdin = fakeTty('\u001b]11;rgb:1111/1111/1313\u0007');
  const theme = await detectTheme({
    stdin,
    stdout: { isTTY: true, write: () => true },
    timeoutMs: 30,
    env: { LIG_VARIANT: 'light-paper' },
    variantPath: join(tmpdir(), 'skilly-absent-variant'),
    platform: 'darwin',
    appearance: async () => 'light',
  });
  assert.equal(theme, 'light');
});

test('the variant the shell last wrote outranks one frozen in the environment', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-variant-'));
  const file = join(dir, 'variant');
  await writeFile(file, 'dark-paper\n');
  assert.equal(await readVariantFile(file), 'dark');
  assert.equal(await readVariantFile(join(dir, 'absent')), null, 'no file is not an answer');

  // A pane inherits the environment of whatever started it, which can be hours
  // old; the file is rewritten on every prompt.
  const theme = await detectTheme({
    stdin: fakeTty('\u001b]11;rgb:ffff/ffff/ffff\u0007'),
    stdout: { isTTY: true, write: () => true },
    timeoutMs: 30,
    env: { LIG_VARIANT: 'light-paper' },
    variantPath: file,
    platform: 'darwin',
    appearance: async () => 'light',
  });
  assert.equal(theme, 'dark');
});
