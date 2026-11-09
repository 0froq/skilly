import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readGlobalLockSkills, uninstalledDeclarations } from './load.js';
import type { DeclaredPackageSkill } from './packages.js';
import type { ListedSkill } from './parse.js';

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

test('dependency skills that were never installed become missing rows', () => {
  const listed: ListedSkill[] = [
    { name: 'alpha', path: '/x/alpha', scope: 'project', agents: [], source: null, sourceUrl: null, sourceType: null, status: 'untracked' },
    { name: 'Writing Plans', path: null, scope: 'project', agents: [], source: '0froq/pack', sourceUrl: null, sourceType: 'github', status: 'missing' },
  ];
  const declared: DeclaredPackageSkill[] = [
    { name: 'ALPHA', packageName: 'pkg-a', version: '1.0.0', skillPath: 'skills/alpha/SKILL.md' },
    { name: 'writing-plans', packageName: 'pkg-b', version: '2.0.0', skillPath: 'SKILL.md' },
    { name: 'demo-skill', packageName: 'demo-pkg', version: '1.2.3', skillPath: 'skills/demo-skill/SKILL.md' },
  ];

  assert.deepEqual(uninstalledDeclarations(declared, listed), [
    {
      name: 'demo-skill',
      path: null,
      scope: 'project',
      agents: [],
      source: 'demo-pkg',
      sourceUrl: null,
      sourceType: 'node_modules',
      status: 'missing',
    },
  ]);
});
