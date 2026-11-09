import assert from 'node:assert/strict';
import test from 'node:test';
import { skillId, type SkillRow } from './model.js';
import {
  agentStateLabel,
  declaredDetail,
  declaredGlyph,
  gitTrackedDetail,
  gitTrackedNote,
  healthColor,
  removeConfirmation,
  removeConfirmationLines,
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
    workspace: 'unknown',
    ...overrides,
  };
}

test('the row glyph follows the declaration, not health (E2)', () => {
  assert.equal(declaredGlyph('package'), '●');
  assert.equal(declaredGlyph('lock'), '○');
  assert.equal(declaredGlyph(undefined), '·');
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

test('colour is health only, with missing above outdated above dirty above unknown (E2)', () => {
  assert.equal(healthColor(row({ name: 'a', scope: 'global', workspace: 'dirty' }), false), 'yellow');
  assert.equal(healthColor(row({ name: 'a', scope: 'global', status: 'missing', workspace: 'dirty' }), false), 'red');
  assert.equal(healthColor(row({ name: 'a', scope: 'global', status: 'unknown' }), false), 'gray');
  assert.equal(healthColor(row({ name: 'a', scope: 'global' }), true), 'magenta');
  assert.equal(healthColor(row({ name: 'a', scope: 'global', workspace: 'visible' }), false), undefined);
});

test('the detail pane separates git tracked from the rest of git state', () => {
  assert.equal(gitTrackedDetail(row({ name: 'a', scope: 'project', workspace: 'tracked' })), 'yes');
  assert.equal(gitTrackedDetail(row({ name: 'a', scope: 'global', workspace: 'unknown' })), '—');
  assert.equal(gitTrackedDetail(row({ name: 'a', scope: 'project', workspace: 'ignored' })), 'no');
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
