import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPath, isInstalledSkillPath, parseStatusZ, type ProjectGit } from './gitstate.js';

function state(input: Partial<ProjectGit> & { entries?: ProjectGit['entries'] }): ProjectGit {
  return {
    projectPath: '/tmp/p',
    entries: input.entries ?? [],
    tracked: input.tracked ?? new Set<string>(),
    headLock: input.headLock ?? null,
    excludeFile: '/tmp/p/.git/info/exclude',
  };
}

test('parseStatusZ keeps codes and paths', () => {
  const entries = parseStatusZ('?? .agents/skills/foo\0 M skills-lock.json\0');
  assert.deepEqual(entries, [
    { path: '.agents/skills/foo', code: '??' },
    { path: 'skills-lock.json', code: ' M' },
  ]);
});

test('parseStatusZ skips the original path of a rename', () => {
  const entries = parseStatusZ('R  skills/new\0skills/old\0');
  assert.deepEqual(entries, [{ path: 'skills/new', code: 'R ' }]);
});

test('classifyPath reports dirty for tracked changes', () => {
  const git = state({ entries: [{ path: 'skills-lock.json', code: ' M' }], tracked: new Set(['skills-lock.json']) });
  const result = classifyPath('skills-lock.json', git);
  assert.equal(result.workspace, 'dirty');
  assert.equal(result.tracked, true);
});

test('classifyPath reports visible for untracked content', () => {
  const git = state({ entries: [{ path: '.agents/skills/foo/SKILL.md', code: '??' }] });
  assert.equal(classifyPath('.agents/skills/foo', git).workspace, 'visible');
});

test('classifyPath reports ignored when only ignore entries match', () => {
  const git = state({ entries: [{ path: '.agents/skills', code: '!!' }] });
  const result = classifyPath('.agents/skills/foo', git);
  assert.equal(result.workspace, 'ignored');
  assert.equal(result.untracked, false);
});

test('classifyPath reports tracked for a clean tracked file', () => {
  const git = state({ tracked: new Set(['skills/foo/SKILL.md']) });
  const result = classifyPath('skills/foo', git);
  assert.equal(result.workspace, 'tracked');
  assert.equal(result.tracked, true);
});

test('classifyPath stays unknown without git state', () => {
  assert.equal(classifyPath('skills/foo', null).workspace, 'unknown');
});

test('isInstalledSkillPath separates installs from repo skill sources', () => {
  assert.equal(isInstalledSkillPath('/p', '/p/.agents/skills/foo'), true);
  assert.equal(isInstalledSkillPath('/p', '/p/.claude/skills/foo'), true);
  assert.equal(isInstalledSkillPath('/p', '/p/skills/foo'), false);
  assert.equal(isInstalledSkillPath('/p', '/elsewhere/.agents/skills/foo'), false);
});
