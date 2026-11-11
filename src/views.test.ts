import assert from 'node:assert/strict';
import test from 'node:test';
import { skillId, type SkillRow } from './model.js';
import {
  agentStateLabel,
  declaredDetail,
  gitCodeLabel,
  gitTint,
  gitTrackedNote,
  healthColor,
  removeConfirmation,
  removeConfirmationLines,
  updateConfirmation,
  updateDetail,
  updateMark,
} from './views.js';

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

test('the detail pane names the declaring file', () => {
  assert.equal(declaredDetail(row({ name: 'demo', scope: 'project', declaredBy: 'package' })), 'package (pack)');
  assert.equal(
    declaredDetail(row({ name: 'demo', scope: 'project', projectPath: '/work/x18n', declaredBy: 'lock' })),
    'lock (x18n skills-lock.json)',
  );
  assert.equal(declaredDetail(row({ name: 'demo', scope: 'global', declaredBy: 'lock' })), 'lock (~/.agents/.skill-lock.json)');
  assert.equal(declaredDetail(row({ name: 'demo', scope: 'global' })), 'no install info');
});

test('colour reads git letters, and grey means the install never landed', () => {
  const tint = (gitCode: string | null) => gitTint(gitCode);

  // Git's letters, in both columns.
  assert.equal(tint('A '), 'green');
  assert.equal(tint('M '), 'yellow');
  assert.equal(tint(' M'), 'yellow');
  assert.equal(tint('MM'), 'yellow');
  assert.equal(tint('R '), 'yellow');
  assert.equal(tint(' D'), 'red');
  assert.equal(tint('D '), 'red');
  // The worktree column wins: added then edited is a modification, edited then
  // deleted is a deletion.
  assert.equal(tint('AM'), 'yellow');
  assert.equal(tint('MD'), 'red');
  assert.equal(tint('AD'), 'red');
  // Clean, untracked, ignored, and unknown paths keep the terminal's own ink.
  assert.equal(tint(''), undefined);
  assert.equal(tint('??'), undefined);
  assert.equal(tint('!!'), undefined);
  assert.equal(tint(null), undefined);

  // A row with a path is coloured only by that path.
  assert.equal(healthColor(row({ name: 'a', scope: 'project', gitCode: 'A ' })), 'green');
  assert.equal(healthColor(row({ name: 'a', scope: 'project', gitCode: ' M' })), 'yellow');
  assert.equal(healthColor(row({ name: 'a', scope: 'project', gitCode: '' })), undefined);
  // A declaration that never reached disk is grey, unless git remembers deleting it.
  assert.equal(healthColor(row({ name: 'a', scope: 'project', path: null, status: 'missing' })), 'gray');
  assert.equal(
    healthColor(row({ name: 'a', scope: 'project', path: null, status: 'missing', gitCode: ' D' })),
    'red',
  );

  assert.equal(updateMark(true), '↑');
  assert.equal(updateMark(false), '');
});

test('the update line names what a check would say and why an update is frozen', () => {
  const base = { name: 'a', scope: 'project' as const, projectPath: '/work/app', source: '0froq/pack' };
  assert.equal(updateDetail(row({ ...base }), undefined), 'not checked');
  assert.equal(updateDetail(row({ ...base }), 'outdated'), 'update available');
  assert.equal(updateDetail(row({ ...base }), 'current'), 'up to date');
  assert.equal(updateDetail(row({ ...base, source: null }), undefined), 'not checked · frozen: no upstream source');
  assert.equal(updateDetail(row({ ...base, lockInHead: true, lockState: 'committed' }), undefined), 'not checked');
  assert.equal(
    updateDetail(row({ ...base, lockInHead: true, lockState: 'committed' }), 'outdated'),
    'update available · rewrites skills-lock.json',
  );
  assert.equal(
    updateDetail(row({ ...base, lockInHead: true, lockState: 'modified' }), 'current'),
    'up to date',
  );
  assert.equal(
    updateDetail(row({ ...base, scope: 'global', lockInHead: true }), 'outdated'),
    'update available',
    'a global row has no project lock, so there is nothing to warn about',
  );
});

test('an update that would rewrite a tracked lock asks first', () => {
  assert.deepEqual(updateConfirmation('cloudflare-sites'), [
    'Update cloudflare-sites? The install rewrites skills-lock.json, which git tracks.',
    'Commit or restore the lock afterwards.  y update · n cancel',
  ]);
});

test('a row says it is being checked while the check is running', () => {
  const base = { name: 'a', scope: 'global' as const };
  assert.equal(updateDetail(row({ ...base }), undefined, { checking: true }), 'checking…');
  assert.equal(updateDetail(row({ ...base }), 'current', { checking: true }), 'up to date');
  // A frozen row will never be answered, so it never claims to be checking.
  assert.equal(
    updateDetail(row({ ...base, source: null }), undefined, { checking: true }),
    'not checked · frozen: no upstream source',
  );
});

test('the detail pane prints git\'s own code for the install path', () => {
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: '??' })), '??');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: '!!' })), '!!');
  // A blank column keeps its place, so the two halves stay readable.
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: 'M ' })), 'M_');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: ' M' })), '_M');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: ' D' })), '_D');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: 'D ' })), 'D_');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: 'MM' })), 'MM');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: '' })), 'clean');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'global', gitCode: null })), '—');
});

test('the remove prompt names what comes back (A1)', () => {
  const locked = row({ name: 'demo', scope: 'project', declaredBy: 'lock', workspace: 'tracked' });
  const text = removeConfirmation([locked]);
  assert.match(text, /Changes skills-lock\.json/);
  assert.match(text, /git restore plus a reinstall/);
  assert.match(text, /path is committed to git/);

  const noSource = row({ name: 'local', scope: 'global', source: null });
  assert.match(removeConfirmation([noSource]), /No upstream source/);

  // A4: a dirty tracked path is still committed, so it carries the same note.
  const dirty = row({ name: 'edited', scope: 'project', source: 'owner/repo', workspace: 'dirty' });
  assert.match(removeConfirmation([dirty]), /path is committed to git/);
});

test('the remove prompt is one sentence per line, so nothing is clipped', () => {
  const locked = row({ name: 'demo', scope: 'project', declaredBy: 'lock', workspace: 'tracked' });
  assert.deepEqual(removeConfirmationLines([locked]), [
    'Remove demo from /work/app?',
    'Changes skills-lock.json; git restore plus a reinstall brings it back.',
    'The path is committed to git; removing it changes the repository.',
    'y remove · n cancel',
  ]);

  const noSource = row({ name: 'local', scope: 'global', source: null });
  assert.deepEqual(removeConfirmationLines([noSource]), [
    'Remove local from global?',
    'No upstream source — this is gone for good.',
    'y remove · n cancel',
  ]);
});

test('a dirty tracked path keeps the committed-path warning', () => {
  assert.match(gitTrackedNote(row({ name: 'a', scope: 'project', workspace: 'dirty' })) ?? '', /path is committed/);
  assert.equal(gitTrackedNote(row({ name: 'a', scope: 'project', workspace: 'visible' })), null);
});

test('the coverage checklist summarises mixed states', () => {
  assert.equal(agentStateLabel(['link', 'link']), 'link');
  assert.equal(agentStateLabel(['link', 'copy']), 'mixed (link 1, copy 1)');
  assert.equal(agentStateLabel([]), 'missing');
});
