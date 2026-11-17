import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyCheck,
  checkPending,
  checkableRows,
  classifyDeclaredBy,
  clearCheck,
  cycleScope,
  isUpdatable,
  markOutdated,
  pendingCheckCount,
  pruneUpdates,
  rewritesLock,
  skillId,
  type SkillRow,
} from './model.js';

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
  const running = { check: { running: true }, updates: { [answered.id]: 'current' as const } };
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

test('an arrow lands per source, not per directory', () => {
  const demo = row({ name: 'demo', scope: 'project' });
  const other = row({ name: 'other', scope: 'project' });
  const outside = row({ name: 'outside', scope: 'project', projectPath: '/work/b' });
  const skills = [demo, other, outside];
  const target = { global: false, projectPath: '/work/app' };

  // The first source answers while the second is still out.
  const partial = markOutdated(skills, {}, target, ['demo']);
  assert.deepEqual(partial, { [demo.id]: 'outdated' });
  assert.equal(pendingCheckCount(skills, partial, [target]), 1, 'only `other` still waits');
  assert.equal(checkPending({ check: { running: true }, updates: partial }, other), true);
  assert.equal(
    checkPending({ check: { running: true }, updates: partial }, demo),
    false,
    'the answered row drops its spinner at once',
  );

  // A name from another directory, or a row with no source, never matches.
  assert.deepEqual(markOutdated([...skills], {}, target, ['outside']), {});
  assert.deepEqual(markOutdated([row({ name: 'demo', scope: 'project', source: null })], {}, target, ['demo']), {});

  // The sweep closes each directory: whatever it did not name is current.
  const settled = applyCheck(skills, partial, target, ['demo']);
  assert.deepEqual(settled, { [demo.id]: 'outdated', [other.id]: 'current' });
  assert.equal(pendingCheckCount(skills, settled, [target]), 0);
});

test('a refresh keeps the answers of rows it still has', () => {
  const kept = row({ name: 'kept', scope: 'global' });
  const gone = row({ name: 'gone', scope: 'global' });
  const updates = { [kept.id]: 'outdated' as const, [gone.id]: 'current' as const };

  // A check can still be out while the scan replaces the list, so answers that
  // still have a row must survive the refresh.
  assert.deepEqual(pruneUpdates([kept], updates), { [kept.id]: 'outdated' });
});

test('a fresh sweep forgets the answers it is about to ask again', () => {
  const global = row({ name: 'global', scope: 'global' });
  const project = row({ name: 'project', scope: 'project' });
  const untouched = row({ name: 'untouched', scope: 'project', projectPath: '/work/b' });
  const updates = { [global.id]: 'current' as const, [project.id]: 'outdated' as const, [untouched.id]: 'current' as const };

  const cleared = clearCheck([global, project, untouched], updates, [{ global: true, projectPath: null }]);
  assert.deepEqual(cleared, { [project.id]: 'outdated', [untouched.id]: 'current' });
  assert.equal(checkPending({ check: { running: true }, updates: cleared }, global), true);
  assert.equal(
    checkableRows([global, project, untouched], [{ global: true, projectPath: null }]).length,
    1,
    'only the rows this sweep would ask about',
  );
});

test('the scope cycle only visits directories this run read', () => {
  assert.deepEqual(cycleScope({ kind: 'all' }, [], 1, false), { kind: 'all' }, 'a lone cwd has nowhere to go');
  assert.deepEqual(cycleScope({ kind: 'all' }, ['/work/app'], 1, false), { kind: 'project', path: '/work/app' });
  assert.deepEqual(cycleScope({ kind: 'all' }, [], 1, true), { kind: 'global' }, 'the global scope is only there when read');
  assert.deepEqual(cycleScope({ kind: 'project', path: '/work/app' }, ['/work/app'], 1, false), { kind: 'all' });
});
