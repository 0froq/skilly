import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyCoveragePlan } from './coverage-apply.js';
import { planCoverage } from './coverage.js';
import type { AgentEntry } from './layout.js';
import { skillId, type SkillRow } from './model.js';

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

test('coverage links and unlinks agent paths but never the canonical skill', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-coverage-'));
  const canonical = join(root, '.agents', 'skills', 'demo');
  await mkdir(canonical, { recursive: true });
  await writeFile(join(canonical, 'SKILL.md'), 'canonical');
  const skill = row({ name: 'demo', scope: 'project', projectPath: root, path: canonical });
  const entries: AgentEntry[] = [
    { agent: '.claude/skills', path: join(root, '.claude', 'skills', 'demo'), kind: 'missing' },
    { agent: '.cursor/skills', path: join(root, '.cursor', 'skills', 'demo'), kind: 'link' },
  ];
  await mkdir(join(root, '.cursor', 'skills'), { recursive: true });
  await symlink('../../.agents/skills/demo', entries[1]!.path);

  const plan = planCoverage(skill, entries, ['.claude/skills']);
  const result = await applyCoveragePlan({ skill, plan, home: root });
  assert.deepEqual(result.errors, []);
  assert.equal((await lstat(entries[0]!.path)).isSymbolicLink(), true);
  assert.equal(await readFile(join(canonical, 'SKILL.md'), 'utf8'), 'canonical');
  await assert.rejects(lstat(entries[1]!.path));
});

test('a missing canonical skill is reported as a promote first', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-coverage-gap-'));
  const skill = row({ name: 'demo', scope: 'project', projectPath: root, path: null });
  const path = join(root, '.claude', 'skills', 'demo');
  const plan = planCoverage(skill, [{ agent: '.claude/skills', path, kind: 'missing' }], ['.claude/skills']);
  const result = await applyCoveragePlan({ skill, plan, home: root });
  assert.equal(result.created.length, 0);
  assert.match(result.skipped[0] ?? '', /promote first/);
  await assert.rejects(lstat(path));
});
