import assert from 'node:assert/strict';
import test from 'node:test';
import { agentLinkTarget, planCoverage } from './coverage.js';
import type { AgentEntry } from './layout.js';
import { skillId, type SkillRow } from './model.js';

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

test('coverage links the desired agents and unlinks the rest', () => {
  const skill = row({ name: 'demo', scope: 'project' });
  const entries: AgentEntry[] = [
    { agent: '.claude/skills', path: '/work/app/.claude/skills/demo', kind: 'link' },
    { agent: '.cursor/skills', path: '/work/app/.cursor/skills/demo', kind: 'missing' },
    { agent: '.zed/skills', path: '/work/app/.zed/skills/demo', kind: 'link' },
  ];
  const plan = planCoverage(skill, entries, ['.claude/skills', '.cursor/skills']);
  assert.deepEqual(plan.create, [
    {
      agent: '.cursor/skills',
      path: '/work/app/.cursor/skills/demo',
      target: '../../.agents/skills/demo',
    },
  ]);
  assert.deepEqual(plan.remove, [{ agent: '.zed/skills', path: '/work/app/.zed/skills/demo' }]);
  assert.equal(agentLinkTarget('demo'), '../../.agents/skills/demo');
});

test('coverage never rewrites a copy or a dangling link', () => {
  const skill = row({ name: 'demo', scope: 'project' });
  const entries: AgentEntry[] = [
    { agent: '.claude/skills', path: '/work/app/.claude/skills/demo', kind: 'copy' },
    { agent: '.cursor/skills', path: '/work/app/.cursor/skills/demo', kind: 'dangling', target: '../gone' },
  ];
  const plan = planCoverage(skill, entries, ['.claude/skills', '.cursor/skills']);
  assert.deepEqual(plan, { create: [], remove: [] });
});

test('coverage skips an agent that does not share the canonical root', () => {
  const skill = row({ name: 'demo', scope: 'project' });
  const entries: AgentEntry[] = [
    { agent: '.config/crush/skills', path: '/work/app/.config/crush/skills/demo', kind: 'missing' },
  ];
  assert.deepEqual(planCoverage(skill, entries, ['.config/crush/skills']), { create: [], remove: [] });
});

test('coverage refuses a link that would overlap its own source', () => {
  const copy = '/work/app/.cursor/skills/demo';
  const skill = row({ name: 'demo', scope: 'project', path: copy, layout: { kind: 'directory', target: null, canonical: false } });
  const entries: AgentEntry[] = [{ agent: '.cursor/skills', path: copy, kind: 'missing' }];
  assert.deepEqual(planCoverage(skill, entries, ['.cursor/skills']), { create: [], remove: [] });
});
