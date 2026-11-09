import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readGlobalLockSkills } from './load.js';

test('global rows read the lock that sits outside every repo', async () => {
  const home = await mkdtemp(join(tmpdir(), 'skilly-global-lock-'));
  assert.equal(await readGlobalLockSkills(home), null, 'no lock, no declaration');

  await mkdir(join(home, '.agents'), { recursive: true });
  await writeFile(
    join(home, '.agents', '.skill-lock.json'),
    JSON.stringify({ version: 1, skills: { demo: { source: '0froq/pack' } } }),
  );
  assert.deepEqual([...((await readGlobalLockSkills(home)) ?? [])], ['demo']);
});
