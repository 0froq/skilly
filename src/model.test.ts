import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPending, classifyDeclaredBy, isUpdatable, rewritesLock, skillId, type SkillRow } from './model.js';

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

test('only a missing source stops an update, and a lock in HEAD asks first', () => {
  assert.equal(isUpdatable(row({ name: 'global', scope: 'global', lockInHead: false })), true);
  assert.equal(
    isUpdatable(row({ name: 'global-locked', scope: 'global', lockInHead: true })),
    true,
    'the global lock sits outside every repo, so a global row keeps its entry',
  );
  assert.equal(
    isUpdatable(row({ name: 'pinned', scope: 'project', lockInHead: true })),
    true,
    'a lock in HEAD turns into a question, not a refusal',
  );
  assert.equal(isUpdatable(row({ name: 'loose', scope: 'project', lockInHead: false })), true);
  assert.equal(isUpdatable(row({ name: 'no-source', scope: 'global', source: null })), false);
  assert.equal(isUpdatable(row({ name: 'no-source-project', scope: 'project', source: null })), false);
});

test('a running check spins only for rows it still owes an answer', () => {
  const answered = row({ name: 'answered', scope: 'global' });
  const waiting = row({ name: 'waiting', scope: 'global' });
  const noSource = row({ name: 'no-source', scope: 'global', source: null });
  const running = { check: { index: 0, scopes: [], running: true }, updates: { [answered.id]: 'current' as const } };
  assert.equal(checkPending(running, waiting), true);
  assert.equal(checkPending(running, answered), false, 'an answer stops the spinner');
  assert.equal(checkPending(running, noSource), false, 'no check will ever answer this row');
  assert.equal(
    checkPending({ ...running, check: { ...running.check, running: false } }, waiting),
    false,
    'nothing spins after the sweep',
  );
});

test('only a project row whose lock is in HEAD rewrites a tracked file', () => {
  assert.equal(rewritesLock(row({ name: 'pinned', scope: 'project', lockInHead: true })), true);
  assert.equal(rewritesLock(row({ name: 'loose', scope: 'project', lockInHead: false })), false);
  assert.equal(
    rewritesLock(row({ name: 'global-locked', scope: 'global', lockInHead: true })),
    false,
    'a global row has no project lock to rewrite',
  );
});
