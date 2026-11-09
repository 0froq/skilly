import assert from 'node:assert/strict';
import test from 'node:test';
import { skillId, type SkillRow } from './model.js';
import {
  agentStateLabel,
  declaredDetail,
  declaredGlyph,
  gitCodeLabel,
  gitTrackedNote,
  healthColor,
  layoutWorthShowing,
  removeConfirmation,
  removeConfirmationLines,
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
    gitCode: null,
    workspace: 'unknown',
    ...overrides,
  };
}

test('the row glyph follows the declaration, not health (E2)', () => {
  assert.equal(declaredGlyph('package'), 'P');
  assert.equal(declaredGlyph('lock'), 'L');
  assert.equal(declaredGlyph(undefined), '');
});

test('the detail pane names the declaring file', () => {
  assert.equal(declaredDetail(row({ name: 'demo', scope: 'project', declaredBy: 'package' })), 'package (pack)');
  assert.equal(
    declaredDetail(row({ name: 'demo', scope: 'project', projectPath: '/work/x18n', declaredBy: 'lock' })),
    'lock (x18n skills-lock.json)',
  );
  assert.equal(declaredDetail(row({ name: 'demo', scope: 'global', declaredBy: 'lock' })), 'lock (~/.agents/.skill-lock.json)');
  assert.equal(declaredDetail(row({ name: 'demo', scope: 'global' })), 'no install info');
});

test('colour is health only: missing, dirty, unknown, everything else quiet (A)', () => {
  assert.equal(healthColor(row({ name: 'a', scope: 'global', workspace: 'dirty' })), 'yellow');
  assert.equal(healthColor(row({ name: 'a', scope: 'global', status: 'missing', workspace: 'dirty' })), 'red');
  assert.equal(healthColor(row({ name: 'a', scope: 'global', status: 'unknown' })), 'gray');
  assert.equal(healthColor(row({ name: 'a', scope: 'global', source: null })), undefined);
  assert.equal(healthColor(row({ name: 'a', scope: 'global', workspace: 'visible' })), undefined);
  assert.equal(updateMark(true), '↑');
  assert.equal(updateMark(false), '');
});

test('the update line names what a check would say and why an update is frozen', () => {
  const base = { name: 'a', scope: 'project' as const, projectPath: '/work/app', source: '0froq/pack' };
  assert.equal(updateDetail(row({ ...base }), undefined), 'not checked');
  assert.equal(updateDetail(row({ ...base }), 'outdated'), 'update available');
  assert.equal(updateDetail(row({ ...base }), 'current'), 'up to date');
  assert.equal(updateDetail(row({ ...base, source: null }), undefined), 'not checked · frozen: no upstream source');
  assert.equal(
    updateDetail(row({ ...base, lockInHead: true, lockState: 'committed' }), undefined),
    'not checked · frozen: the lock is committed in HEAD',
  );
  assert.equal(
    updateDetail(row({ ...base, lockInHead: true, lockState: 'working' }), undefined),
    'not checked · frozen: the project has a lock file',
  );
});

test('the detail pane prints git\'s own code for the install path', () => {
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: '??' })), '??');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: '!!' })), '!!');
  assert.equal(gitCodeLabel(row({ name: 'a', scope: 'project', gitCode: 'M ' })), 'M');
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

test('the layout row only shows when the path is unusual', () => {
  const dir = { kind: 'directory' as const, target: null, canonical: true };
  const copy = { kind: 'directory' as const, target: null, canonical: false };
  const link = { kind: 'symlink' as const, target: '../../node_modules/x/skills/x', canonical: true };
  const gone = { kind: 'missing' as const, target: null, canonical: false };

  assert.equal(layoutWorthShowing(row({ name: 'a', scope: 'project', declaredBy: 'package', layout: link })), false);
  assert.equal(layoutWorthShowing(row({ name: 'a', scope: 'project', declaredBy: 'lock', layout: dir })), false);
  assert.equal(layoutWorthShowing(row({ name: 'a', scope: 'project', layout: dir })), false);
  assert.equal(layoutWorthShowing(row({ name: 'a', scope: 'project', layout: gone })), false);
  assert.equal(layoutWorthShowing(row({ name: 'a', scope: 'project', layout: copy })), true);
  assert.equal(layoutWorthShowing(row({ name: 'a', scope: 'project', declaredBy: 'lock', layout: link })), true);
  assert.equal(layoutWorthShowing(row({ name: 'a', scope: 'project', layout: link })), true);
});
