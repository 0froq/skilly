import assert from 'node:assert/strict';
import test from 'node:test';
import { skillId, type SkillRow } from './model.js';
import { checkTargets, updateAllRows, updateAllTargets } from './targets.js';

function row(name: string, scope: 'global' | 'project', status: SkillRow['status'], projectPath: string | null): SkillRow {
  return {
    id: skillId(scope, projectPath, name),
    name,
    path: null,
    scope,
    projectPath,
    agents: [],
    source: status === 'untracked' ? null : 'o/r',
    sourceUrl: null,
    sourceType: null,
    status,
    layout: { kind: 'missing', target: null, canonical: false },
    blurb: null,
    lockInHead: false,
    lockCode: null,
    gitCode: null,
    workspace: 'unknown',
  };
}

test('check and update targets follow the active scope', () => {
  const skills = [
    row('alpha', 'global', 'tracked', null),
    row('beta', 'project', 'tracked', '/work/app'),
    row('gamma', 'project', 'untracked', '/work/app'),
  ];
  assert.deepEqual(checkTargets({ skills, scope: { kind: 'all' }, query: '', marked: [] }).map((target) => target.projectPath), [
    null,
    '/work/app',
  ]);
  assert.deepEqual(updateAllTargets({ skills, scope: { kind: 'project', path: '/work/app' }, query: 'beta', marked: [] }), [
    { global: false, projectPath: '/work/app', names: ['beta'] },
  ]);
  assert.deepEqual(updateAllTargets({ skills, scope: { kind: 'all' }, query: 'gamma', marked: [] }), []);
});

test('check targets are never gated by update eligibility', () => {
  const noSource = row('alpha', 'global', 'untracked', null);
  assert.deepEqual(checkTargets({ skills: [noSource], scope: { kind: 'global' }, query: '', marked: [] }), [
    { global: true, projectPath: null },
  ]);

  const locked = row('beta', 'project', 'tracked', '/work/app');
  locked.lockInHead = true;
  const orphan = row('gamma', 'project', 'untracked', '/work/other');
  assert.deepEqual(checkTargets({ skills: [locked, orphan], scope: { kind: 'all' }, query: '', marked: [] }), [
    { global: false, projectPath: '/work/app' },
    { global: false, projectPath: '/work/other' },
  ]);
});

test('update-all targets are gated by update eligibility in every scope', () => {
  const noSource = row('alpha', 'global', 'untracked', null);
  assert.deepEqual(updateAllTargets({ skills: [noSource], scope: { kind: 'global' }, query: '', marked: [] }), []);
});

test('a project whose lock is committed in HEAD still gets an update-all target (B3)', () => {
  const locked = row('beta', 'project', 'tracked', '/work/app');
  locked.lockInHead = true;
  const model = { skills: [locked], scope: { kind: 'project' as const, path: '/work/app' }, query: '', marked: [] };
  assert.deepEqual(updateAllTargets(model), [{ global: false, projectPath: '/work/app' }]);
  assert.deepEqual(
    updateAllRows(model).map((skill) => skill.name),
    ['beta'],
    'the caller can see the lock rewrite coming',
  );

  const global = row('alpha', 'global', 'tracked', null);
  assert.deepEqual(
    updateAllTargets({ skills: [locked, global], scope: { kind: 'all' }, query: '', marked: [] }).map(
      (target) => target.projectPath,
    ),
    [null, '/work/app'],
  );
});
