import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyConsistency } from './consistency-apply.js';
import { planConsistency } from './consistency.js';
import { agentSkillDirs, type AgentDir, type PathKind, type PathProbe } from './layout.js';
import { skillId, type ConsistencyView, type SkillRow } from './model.js';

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

function probeFrom(kinds: Record<string, PathKind>): (path: string) => Promise<PathProbe> {
  return async (path) => ({ kind: kinds[path] ?? 'missing', target: null });
}

const DIRS: AgentDir[] = [
  { agent: '.claude/skills', path: '/work/app/.claude/skills' },
  { agent: '.cursor/skills', path: '/work/app/.cursor/skills' },
  { agent: '.config/crush/skills', path: '/work/app/.config/crush/skills' },
];

test('an orphan copy is promoted, a copy on both sides is a conflict', async () => {
  const orphan = row({ name: 'demo', scope: 'project', path: '/work/app/.claude/skills/demo' });
  const promoted = await planConsistency([orphan], DIRS, {
    probe: probeFrom({
      '/work/app/.claude/skills/demo': 'directory',
      '/work/app/.cursor/skills/demo': 'missing',
    }),
  });
  assert.deepEqual(
    promoted.promotes.map((step) => [step.from, step.to]),
    [['/work/app/.claude/skills/demo', '/work/app/.agents/skills/demo']],
  );
  assert.deepEqual(promoted.conflicts, []);
  assert.deepEqual(promoted.dangling, []);

  const both = await planConsistency([orphan], DIRS, {
    probe: probeFrom({
      '/work/app/.agents/skills/demo': 'directory',
      '/work/app/.claude/skills/demo': 'directory',
    }),
  });
  assert.deepEqual(both.promotes, []);
  assert.deepEqual(
    both.conflicts.map((step) => [step.agentPath, step.canonicalPath, step.hasSource]),
    [['/work/app/.claude/skills/demo', '/work/app/.agents/skills/demo', true]],
  );

  const noSource = await planConsistency([row({ name: 'demo', scope: 'project', source: null })], DIRS, {
    probe: probeFrom({
      '/work/app/.agents/skills/demo': 'directory',
      '/work/app/.claude/skills/demo': 'directory',
    }),
  });
  assert.deepEqual(noSource.conflicts.map((step) => step.hasSource), [false]);
});

test('a canonical directory is never a promote candidate and a dead link is dangling', async () => {
  const canonical = row({ name: 'demo', scope: 'project' });
  const plan = await planConsistency([canonical], DIRS, {
    probe: probeFrom({
      '/work/app/.agents/skills/demo': 'directory',
      '/work/app/.claude/skills/demo': 'link',
      '/work/app/.cursor/skills/demo': 'dangling',
      '/work/app/.config/crush/skills/demo': 'directory',
    }),
  });
  assert.deepEqual(plan.promotes, []);
  assert.deepEqual(plan.dangling.map((step) => step.path), ['/work/app/.cursor/skills/demo']);
  assert.deepEqual(plan.conflicts, [], 'an agent link is already consistent, never a conflict');
});

test('a dangling canonical link is reported and never offered as a promote', async () => {
  const skill = row({ name: 'demo', scope: 'project' });
  const plan = await planConsistency([skill], DIRS, {
    probe: probeFrom({
      '/work/app/.agents/skills/demo': 'dangling',
      '/work/app/.claude/skills/demo': 'directory',
    }),
  });
  assert.deepEqual(plan.promotes, [], 'lstat succeeds on the dead link, so a promote could only fail');
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.dangling.map((step) => step.path), ['/work/app/.agents/skills/demo']);
});

test('an agent holding nothing is coverage, not consistency', async () => {
  const skill = row({ name: 'demo', scope: 'project' });
  const plan = await planConsistency([skill], DIRS, { probe: probeFrom({}) });
  assert.deepEqual(plan, { promotes: [], conflicts: [], dangling: [] });
});

test('an agent that does not share the canonical root is skipped', async () => {
  const skill = row({ name: 'demo', scope: 'project' });
  const plan = await planConsistency([skill], DIRS, {
    probe: probeFrom({ '/work/app/.config/crush/skills/demo': 'directory' }),
  });
  assert.deepEqual(plan.promotes, []);
});

test('consistency reads the real store when no probe is injected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-consistency-'));
  const copy = join(root, '.claude', 'skills', 'demo');
  await mkdir(copy, { recursive: true });
  const skill = row({ name: 'demo', scope: 'project', projectPath: root, path: copy });
  const plan = await planConsistency([skill], agentSkillDirs({ scope: 'project', projectPath: root }));
  assert.deepEqual(
    plan.promotes.map((step) => [step.from, step.to]),
    [[copy, join(root, '.agents', 'skills', 'demo')]],
  );
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.dangling, []);
});

test('an agent directory symlinked into the canonical store is the same copy, never a conflict', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-consistency-shared-'));
  const canonical = join(root, '.agents', 'skills', 'demo');
  await mkdir(canonical, { recursive: true });
  await writeFile(join(canonical, 'SKILL.md'), 'only copy');
  await mkdir(join(root, '.claude'), { recursive: true });
  await symlink(join(root, '.agents', 'skills'), join(root, '.claude', 'skills'), 'dir');

  // The row's path is reached through the symlinked agent dir, so the entry stays
  // a real copy and `sameRealPath` is what keeps it out of conflicts.
  const skill = row({
    name: 'demo',
    scope: 'project',
    projectPath: root,
    path: join(root, '.claude', 'skills', 'demo'),
  });
  const plan = await planConsistency([skill], agentSkillDirs({ scope: 'project', projectPath: root }));
  assert.deepEqual(plan.promotes, []);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.dangling, []);

  const view: ConsistencyView = { plan, scopeLabel: 'project', include: [], choices: {}, index: 0 };
  const outcome = await applyConsistency(plan, view);
  assert.equal(outcome.notice, 'Consistency: nothing chosen');
  assert.deepEqual(outcome.errors, []);
  assert.equal((await lstat(canonical)).isDirectory(), true);
  assert.equal(await readFile(join(canonical, 'SKILL.md'), 'utf8'), 'only copy');
});
