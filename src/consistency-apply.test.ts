import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyConsistency } from './consistency-apply.js';
import type { ConsistencyPlan } from './consistency.js';
import { skillId, type ConsistencyView, type SkillRow } from './model.js';
import { conflictKey, promoteKey } from './views.js';

function row(overrides: Partial<SkillRow> & Pick<SkillRow, 'name' | 'scope'>): SkillRow {
  const projectPath = overrides.projectPath ?? (overrides.scope === 'project' ? '/work/app' : null);
  return {
    id: skillId(overrides.scope, projectPath, overrides.name),
    path: '/work/app/.agents/skills/demo',
    projectPath,
    agents: [],
    source: '0froq/pack',
    sourceUrl: null,
    sourceType: 'github',
    status: 'tracked',
    layout: { kind: 'directory', target: null, canonical: true },
    blurb: null,
    lockInHead: false,
    lockCode: null,
    gitCode: null,
    workspace: 'unknown',
    ...overrides,
  };
}

async function seed(path: string, body: string): Promise<void> {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'SKILL.md'), body);
}

test('a promote moves the orphan into the canonical store and leaves a link', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-promote-'));
  const from = join(root, '.claude', 'skills', 'demo');
  const to = join(root, '.agents', 'skills', 'demo');
  await seed(from, 'orphan');
  const skill = row({ name: 'demo', scope: 'project', projectPath: root, path: from });
  const plan: ConsistencyPlan = { promotes: [{ skill, from, to }], conflicts: [], dangling: [] };
  const view: ConsistencyView = {
    plan,
    scopeLabel: 'project',
    include: [promoteKey(skill, from)],
    choices: {},
    index: 0,
  };

  const outcome = await applyConsistency(plan, view);
  assert.deepEqual(outcome.errors, []);
  assert.equal((await lstat(to)).isDirectory(), true);
  assert.equal((await lstat(from)).isSymbolicLink(), true);
  assert.equal(await readFile(join(from, 'SKILL.md'), 'utf8'), 'orphan');
});

test('a conflict can keep the canonical copy or the agent copy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-conflict-'));
  const canonical = join(root, '.agents', 'skills', 'demo');
  const agent = join(root, '.claude', 'skills', 'demo');
  await seed(canonical, 'canonical');
  await seed(agent, 'local');
  const skill = row({ name: 'demo', scope: 'project', projectPath: root });
  const plan: ConsistencyPlan = {
    promotes: [],
    conflicts: [{ skill, agentPath: agent, canonicalPath: canonical, hasSource: true }],
    dangling: [],
  };
  const key = conflictKey(skill, agent);

  const noSourcePlan: ConsistencyPlan = {
    ...plan,
    conflicts: [{ ...plan.conflicts[0]!, hasSource: false }],
  };
  const refused: ConsistencyView = { plan: noSourcePlan, scopeLabel: 'project', include: [], choices: { [key]: 'upstream' }, index: 0 };
  assert.deepEqual((await applyConsistency(noSourcePlan, refused)).errors, []);
  assert.equal((await lstat(agent)).isDirectory(), true);
  assert.equal((await lstat(agent)).isSymbolicLink(), false);

  const upstream: ConsistencyView = { plan, scopeLabel: 'project', include: [], choices: { [key]: 'upstream' }, index: 0 };
  assert.deepEqual((await applyConsistency(plan, upstream)).errors, []);
  assert.equal((await lstat(agent)).isSymbolicLink(), true);
  assert.equal(await readFile(join(canonical, 'SKILL.md'), 'utf8'), 'canonical');

  const local: ConsistencyView = { plan, scopeLabel: 'project', include: [], choices: { [key]: 'local' }, index: 0 };
  await rm(agent, { recursive: true, force: false });
  await seed(agent, 'local');
  assert.deepEqual((await applyConsistency(plan, local)).errors, []);
  assert.equal((await lstat(agent)).isSymbolicLink(), true);
  assert.equal(await readFile(join(canonical, 'SKILL.md'), 'utf8'), 'local');
});

test('a conflict whose agent path resolves to the canonical copy is skipped on either side', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-conflict-shared-'));
  const canonical = join(root, '.agents', 'skills', 'demo');
  await seed(canonical, 'only copy');
  await mkdir(join(root, '.claude'), { recursive: true });
  await symlink(join(root, '.agents', 'skills'), join(root, '.claude', 'skills'), 'dir');
  const agent = join(root, '.claude', 'skills', 'demo');

  const skill = row({ name: 'demo', scope: 'project', projectPath: root });
  const plan: ConsistencyPlan = {
    promotes: [],
    conflicts: [{ skill, agentPath: agent, canonicalPath: canonical, hasSource: true }],
    dangling: [],
  };
  const view = (choice: 'local' | 'upstream'): ConsistencyView => ({
    plan,
    scopeLabel: 'project',
    include: [],
    choices: { [conflictKey(skill, agent)]: choice },
    index: 0,
  });

  for (const choice of ['local', 'upstream'] as const) {
    const outcome = await applyConsistency(plan, view(choice));
    assert.equal(outcome.errors.length, 1);
    assert.match(outcome.errors[0] ?? '', /agent path is the canonical path/);
    assert.equal((await lstat(canonical)).isDirectory(), true);
    assert.equal(await readFile(join(canonical, 'SKILL.md'), 'utf8'), 'only copy');
  }
});
