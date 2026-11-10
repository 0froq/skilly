import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyDeclaredBy, isUpdatable, skillId, type SkillRow } from './model.js';

function row(overrides: Partial<SkillRow> & Pick<SkillRow, 'name' | 'scope'>): SkillRow {
  const projectPath = overrides.projectPath ?? (overrides.scope === 'project' ? '/work/app' : null);
  return {
    id: skillId(overrides.scope, projectPath, overrides.name),
    path: '/tmp/skill',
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

test('a package dependency wins over the lock, and no declaration stays absent', () => {
  const lockNames = new Set(['pinned', 'from-package']);
  assert.equal(classifyDeclaredBy({ name: 'from-package', sourceType: 'node_modules', lockNames }), 'package');
  assert.equal(classifyDeclaredBy({ name: 'pinned', sourceType: 'github', lockNames }), 'lock');
  assert.equal(classifyDeclaredBy({ name: 'handmade', sourceType: 'local', lockNames }), undefined);
  assert.equal(
    classifyDeclaredBy({ name: 'pinned', sourceType: 'github', lockNames: null }),
    undefined,
    'a lock that exists only in the working tree is not a declaration',
  );
});

test('update needs a source and never rewrites a lock committed in HEAD', () => {
  assert.equal(isUpdatable(row({ name: 'global', scope: 'global', lockInHead: false })), true);
  assert.equal(
    isUpdatable(row({ name: 'global-locked', scope: 'global', lockInHead: true })),
    true,
    'the global lock sits outside every repo, so a global row keeps its entry',
  );
  assert.equal(isUpdatable(row({ name: 'pinned', scope: 'project', lockInHead: true })), false);
  assert.equal(isUpdatable(row({ name: 'loose', scope: 'project', lockInHead: false })), true);
  assert.equal(isUpdatable(row({ name: 'no-source', scope: 'global', source: null })), false);
  assert.equal(isUpdatable(row({ name: 'no-source-project', scope: 'project', source: null })), false);
});
