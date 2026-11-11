import assert from 'node:assert/strict';
import test from 'node:test';
import { skillId, visibleSkills, type AppModel, type ConsistencyView, type SkillRow } from './model.js';
import { blankKey, reduceKey, type KeyInfo, type KeyPress } from './reduce.js';
import type { ConsistencyPlan } from './consistency.js';
import { promoteKey } from './views.js';

function press(input: string, extra: Partial<KeyInfo> = {}): KeyPress {
  return { input, key: { ...blankKey(), ...extra } };
}

function row(overrides: Partial<SkillRow> & Pick<SkillRow, 'name' | 'scope' | 'status'>): SkillRow {
  const projectPath = overrides.projectPath ?? (overrides.scope === 'project' ? '/work/app' : null);
  return {
    id: skillId(overrides.scope, projectPath, overrides.name),
    path: '/tmp/skill',
    projectPath,
    agents: ['Cursor'],
    source: overrides.status === 'untracked' ? null : '0froq/pack',
    sourceUrl: null,
    sourceType: overrides.status === 'untracked' ? null : 'github',
    layout: { kind: 'directory', target: null, canonical: false },
    blurb: null,
    lockInHead: false,
    lockCode: null,
    gitCode: null,
    workspace: 'unknown',
    ...overrides,
  };
}

function model(skills: SkillRow[]): AppModel {
  return {
    phase: { type: 'browse' },
    configPath: '/tmp/skilly/config.toml',
    globs: ['~/code/0froq/**'],
    projects: ['/work/app'],
    discoverNotes: [],
    skills,
    scope: { kind: 'all' },
    query: '',
    selected: 0,
    notice: '',
    logText: '',
    updates: {},
    scan: null,
    leftover: [],
    marked: [],
    check: null,
  };
}

test('movement, scope, and filter stay inside the visible list', () => {
  const start = model([
    row({ name: 'alpha', scope: 'global', status: 'tracked' }),
    row({ name: 'beta', scope: 'project', status: 'untracked', projectPath: '/work/app' }),
  ]);
  const down = reduceKey(start, press('j'));
  assert.equal(down.model.selected, 1);
  assert.equal(down.effect.type, 'none');

  const scoped = reduceKey(down.model, press('f'));
  assert.equal(scoped.model.scope.kind, 'global');
  assert.equal(scoped.model.selected, 0);

  let filtering = reduceKey(start, press('/')).model;
  filtering = reduceKey(filtering, press('beta')).model;
  assert.equal(filtering.query, 'beta');
  assert.deepEqual(visibleSkills(filtering).map((skill) => skill.name), ['beta']);
  const applied = reduceKey(filtering, press('', { return: true }));
  assert.equal(applied.model.phase.type, 'browse');
  assert.equal(applied.model.query, 'beta');
});

test('a skill with no source is not sent to update and says why', () => {
  const start = model([row({ name: 'beta', scope: 'project', status: 'untracked', projectPath: '/work/app' })]);
  const result = reduceKey(start, press('u'));
  assert.equal(result.effect.type, 'none');
  assert.match(result.model.notice, /no upstream source/);
});

function lockedModel(): AppModel {
  const committed = row({ name: 'gamma', scope: 'project', status: 'tracked', projectPath: '/work/app' });
  committed.lockInHead = true;
  return model([committed]);
}

test('a lock in HEAD asks before an update rewrites a file git tracks (A3)', () => {
  const asked = reduceKey(lockedModel(), press('u'));
  assert.equal(asked.effect.type, 'none', 'nothing runs until the question is answered');
  assert.deepEqual(asked.model.phase, { type: 'confirm-update', all: false });

  const yes = reduceKey(asked.model, press('y'));
  assert.equal(yes.effect.type, 'update-one');
  assert.equal(yes.model.phase.type, 'busy');

  const no = reduceKey(asked.model, press('n'));
  assert.equal(no.effect.type, 'none');
  assert.equal(no.model.phase.type, 'browse');
  assert.equal(no.model.notice, 'Update cancelled');
});

test('U asks once when a lock in HEAD is in the way', () => {
  const asked = reduceKey(lockedModel(), press('U'));
  assert.equal(asked.effect.type, 'none');
  assert.deepEqual(asked.model.phase, { type: 'confirm-update', all: true });
  assert.equal(reduceKey(asked.model, press('y')).effect.type, 'update-all');
});

test('a running command keeps the keys that only move the cursor', () => {
  const alpha = row({ name: 'alpha', scope: 'project', status: 'tracked', projectPath: '/work/app' });
  const beta = row({ name: 'beta', scope: 'project', status: 'tracked', projectPath: '/work/app' });
  const running = { ...model([alpha, beta]), phase: { type: 'busy' as const } };

  const down = reduceKey(running, press('j'));
  assert.equal(down.model.phase.type, 'busy', 'the command keeps its lock');
  assert.notEqual(down.model.selected, running.selected);

  // The cursor starts on the section header, so step onto a row before marking.
  const marked = reduceKey(down.model, press(' '));
  assert.equal(marked.model.marked.length, 1, 'marking is local, so it stays open');
  assert.equal(marked.model.phase.type, 'busy');

  assert.equal(reduceKey(running, press('d')).effect.type, 'none', 'no second command while one runs');
  assert.equal(reduceKey(running, press('u')).effect.type, 'none');
  assert.equal(reduceKey(running, press('r')).effect.type, 'none');
  assert.equal(reduceKey(running, press('a')).effect.type, 'none');
});

test('a lock that is only in the working tree asks nothing', () => {
  const loose = row({ name: 'delta', scope: 'project', status: 'tracked', projectPath: '/work/app' });
  const result = reduceKey(model([loose]), press('u'));
  assert.equal(result.effect.type, 'update-one');
});

test('an update refusal names the rows update would act on, not the cursor row', () => {
  const alpha = row({ name: 'alpha', scope: 'global', status: 'tracked' });
  const beta = row({ name: 'beta', scope: 'project', status: 'untracked', projectPath: '/work/app' });
  const start = { ...model([alpha, beta]), marked: [beta.id] };
  const result = reduceKey(start, press('u'));
  assert.equal(result.effect.type, 'none');
  assert.equal(result.model.notice, 'beta cannot be updated: no upstream source');
});

test('remove asks before emitting a remove effect', () => {
  const start = model([row({ name: 'alpha', scope: 'global', status: 'tracked' })]);
  const asked = reduceKey(start, press('d'));
  assert.equal(asked.model.phase.type, 'confirm-remove');
  assert.equal(asked.effect.type, 'none');
  const confirmed = reduceKey(asked.model, press('y'));
  assert.equal(confirmed.effect.type, 'remove');
  if (confirmed.effect.type === 'remove') assert.equal(confirmed.effect.skills[0]?.name, 'alpha');
});

test('add wizard emits a global symlink install', () => {
  const start = model([row({ name: 'alpha', scope: 'global', status: 'tracked' })]);
  let current = reduceKey(start, press('a')).model;
  current = reduceKey(current, press('o')).model;
  current = reduceKey(current, press('w')).model;
  current = reduceKey(current, press('', { return: true })).model;
  current = reduceKey(current, press('', { return: true })).model;
  current = reduceKey(current, press('', { return: true })).model;
  const done = reduceKey(current, press('', { return: true }));
  assert.equal(done.effect.type, 'add');
  if (done.effect.type === 'add') {
    assert.equal(done.effect.source, 'ow');
    assert.equal(done.effect.skill, '*');
    assert.equal(done.effect.agents, '*');
    assert.equal(done.effect.global, true);
  }
});

test('check and quit are explicit effects', () => {
  const start = model([row({ name: 'alpha', scope: 'global', status: 'tracked' })]);
  assert.equal(reduceKey(start, press('c')).effect.type, 'check');
  assert.equal(reduceKey(start, press('U')).effect.type, 'update-all');
  assert.equal(reduceKey(start, press('q')).effect.type, 'quit');
});

test('selecting a section header marks the whole section', () => {
  const start = model([
    row({ name: 'alpha', scope: 'global', status: 'tracked' }),
    row({ name: 'beta', scope: 'global', status: 'tracked' }),
    row({ name: 'gamma', scope: 'project', status: 'tracked' }),
  ]);
  const names = (model: AppModel): string[] =>
    model.skills.filter((skill) => model.marked.includes(skill.id)).map((skill) => skill.name);
  const marked = reduceKey(start, press(' ')).model;
  assert.deepEqual(names(marked), ['alpha', 'beta']);
  assert.equal(marked.selected, 0, 'marking leaves the cursor where it is');
  const again = reduceKey(marked, press(' ')).model;
  assert.deepEqual(names(again), [], 'a second press unmarks the section');
});

test('a header cursor removes every skill skilly owns in its section', () => {
  const start = model([
    row({ name: 'alpha', scope: 'global', status: 'tracked' }),
    row({ name: 'beta', scope: 'global', status: 'tracked', declaredBy: 'package', sourceType: 'node_modules' }),
  ]);
  const asked = reduceKey(start, press('d'));
  assert.equal(asked.model.phase.type, 'confirm-remove');
  const done = reduceKey(asked.model, press('y'));
  assert.equal(done.effect.type, 'remove');
  if (done.effect.type === 'remove') assert.deepEqual(done.effect.skills.map((s) => s.name), ['alpha', 'beta']);
});

test('check, plan, conflict, apply, and coverage keys reach their effects', () => {
  const promote = row({ name: 'alpha', scope: 'project', status: 'tracked' });
  const conflict = row({ name: 'beta', scope: 'project', status: 'tracked' });
  const plan: ConsistencyPlan = {
    promotes: [
      {
        skill: promote,
        from: '/work/app/.claude/skills/alpha',
        to: '/work/app/.agents/skills/alpha',
      },
    ],
    conflicts: [
      {
        skill: conflict,
        agentPath: '/work/app/.claude/skills/beta',
        canonicalPath: '/work/app/.agents/skills/beta',
        hasSource: true,
      },
    ],
    dangling: [],
  };
  const view: ConsistencyView = { plan, scopeLabel: 'project', include: [], choices: {}, index: 0 };

  const browsed = model([promote, conflict]);
  assert.equal(reduceKey(browsed, press('p')).effect.type, 'consistency-plan');

  const planModel: AppModel = { ...model([promote, conflict]), phase: { type: 'consistency', view } };
  const toggled = reduceKey(planModel, press(' '));
  assert.equal(toggled.effect.type, 'none');
  assert.equal(toggled.model.phase.type, 'consistency');
  if (toggled.model.phase.type === 'consistency') {
    assert.deepEqual(toggled.model.phase.view.include, [promoteKey(promote, plan.promotes[0]!.from)]);
  }

  const onConflict: AppModel = { ...planModel, phase: { type: 'consistency', view: { ...view, index: 1 } } };
  const untouched = reduceKey(onConflict, press(' ')).model;
  assert.equal(untouched.phase.type, 'consistency');
  if (untouched.phase.type === 'consistency') assert.deepEqual(untouched.phase.view.include, []);

  const opened = reduceKey(onConflict, press('', { return: true }));
  assert.equal(opened.effect.type, 'conflict-open');
  if (opened.effect.type === 'conflict-open') assert.equal(opened.effect.index, 0);

  assert.equal(reduceKey(planModel, press('a')).effect.type, 'consistency-apply');
  assert.equal(reduceKey(model([promote, conflict]), press('v')).effect.type, 'coverage-open');

  const coverage: AppModel = {
    ...model([promote]),
    phase: {
      type: 'coverage',
      view: {
        skills: [promote],
        agents: [{ agent: '.claude/skills', states: ['copy'] }],
        desired: ['.claude/skills'],
        index: 0,
      },
    },
  };
  assert.equal(reduceKey(coverage, press('a')).effect.type, 'coverage-apply');
});
