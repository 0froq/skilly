import assert from 'node:assert/strict';
import test from 'node:test';
import { groupSkills, listWindow, sectionLabel } from './groups.js';
import { skillId, type SkillRow } from './model.js';

function row(name: string, scope: 'global' | 'project', projectPath: string | null, status: SkillRow['status'] = 'tracked'): SkillRow {
  return {
    id: skillId(scope, projectPath, name),
    name,
    path: null,
    scope,
    projectPath,
    agents: [],
    source: null,
    sourceUrl: null,
    sourceType: null,
    status,
    layout: { kind: 'directory', target: null, canonical: false },
    blurb: null,
    lockInHead: false,
    workspace: 'unknown',
  };
}

test('skills are grouped under global and each project', () => {
  const skills = [
    row('writing-plans', 'global', null),
    row('yab-browser', 'global', null, 'untracked'),
    row('ghfs', 'project', '/home/user/code/0froq/ghfs', 'untracked'),
    row('devframe', 'project', '/home/user/code/0froq/ghfs', 'untracked'),
    row('academic-paper', 'project', '/home/user/code/0froq/warming-pathways', 'missing'),
  ];
  const entries = groupSkills(skills, '/home/user');
  assert.deepEqual(
    entries.map((entry) => (entry.kind === 'header' ? `header:${entry.label}` : entry.skill.name)),
    [
      'header:global',
      'writing-plans',
      'yab-browser',
      'header:~/code/0froq/ghfs',
      'ghfs',
      'devframe',
      'header:~/code/0froq/warming-pathways',
      'academic-paper',
    ],
  );
});

test('the section header carries the lock state (E2)', () => {
  const committed = row('alpha', 'project', '/work/app');
  committed.lockState = 'committed';
  const working = row('beta', 'project', '/work/other');
  working.lockState = 'working';
  const none = row('gamma', 'project', '/work/plain');
  assert.equal(sectionLabel(committed, '/work'), '~/app ⚿');
  assert.equal(sectionLabel(working, '/work'), '~/other ⚿̸');
  assert.equal(sectionLabel(none, '/work'), '~/plain');
});

test('the section header stays with the selected skill', () => {
  const skills = [row('alpha', 'global', null), row('beta', 'project', '/work/app', 'missing')];
  const entries = groupSkills(skills);
  const window = listWindow(entries, 3, 2);
  assert.equal(window[0]?.kind, 'header');
  assert.equal(window[1]?.kind, 'skill');
  if (window[1]?.kind === 'skill') assert.equal(window[1].skill.name, 'beta');
});

test('the cursor can sit on a section header', () => {
  const skills = [row('alpha', 'global', null), row('beta', 'project', '/work/app', 'missing')];
  const entries = groupSkills(skills);
  const window = listWindow(entries, 2, 2);
  assert.equal(window[0]?.kind, 'header');
  assert.equal(window[1]?.kind, 'skill');
  if (window[1]?.kind === 'skill') assert.equal(window[1].skill.name, 'beta');
});
