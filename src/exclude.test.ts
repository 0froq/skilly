import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyExclude, planExclude } from './exclude.js';

async function excludeFile(initial = ''): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-exclude-'));
  const file = join(dir, 'exclude');
  if (initial) await writeFile(file, initial, 'utf8');
  return file;
}

test('planExclude adds a managed block', async () => {
  const file = await excludeFile('# user comment\nnode_modules\n');
  const plan = await planExclude(file, ['.agents/skills/', 'skills-lock.json']);
  assert.equal(plan.error, null);
  assert.equal(plan.changed, true);
  assert.deepEqual(plan.added, ['.agents/skills/', 'skills-lock.json']);

  await applyExclude(plan);
  const text = await readFile(file, 'utf8');
  assert.match(text, /# user comment/);
  assert.match(text, /^node_modules$/m);
  assert.match(text, />>> skilly:local-installs >>>/);
  assert.match(text, /^\.agents\/skills\/$/m);
});

test('planExclude is idempotent', async () => {
  const file = await excludeFile();
  const first = await planExclude(file, ['.agents/skills/']);
  await applyExclude(first);

  const second = await planExclude(file, ['.agents/skills/']);
  assert.equal(second.changed, false);
  assert.deepEqual(second.added, []);
});

test('planExclude replaces a stale block instead of duplicating it', async () => {
  const file = await excludeFile();
  await applyExclude(await planExclude(file, ['.agents/skills/', '.zed/skills/']));

  const next = await planExclude(file, ['.agents/skills/']);
  assert.equal(next.changed, true);
  await applyExclude(next);

  const text = await readFile(file, 'utf8');
  assert.equal(text.match(/>>> skilly:local-installs >>>/g)?.length, 1);
  assert.doesNotMatch(text, /\.zed\/skills\//);
});

test('planExclude keeps user lines outside the block', async () => {
  const file = await excludeFile('keep-me\n');
  await applyExclude(await planExclude(file, ['.agents/skills/']));
  const text = await readFile(file, 'utf8');
  assert.match(text, /^keep-me$/m);
});

test('planExclude reports a missing git exclude file', async () => {
  const plan = await planExclude(null, ['.agents/skills/']);
  assert.equal(plan.file, null);
  assert.equal(plan.changed, false);
  assert.equal(plan.error, 'no git exclude file');
});
