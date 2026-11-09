import assert from 'node:assert/strict';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readSkillBlurb } from './blurb.js';
import { agentSkillDirs, inspectLayout, scanAgentEntries, sharesCanonicalRoot } from './layout.js';

test('layout describes the skill path alone', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-layout-'));
  const canonical = join(root, '.agents', 'skills', 'demo');
  await mkdir(canonical, { recursive: true });
  await writeFile(
    join(canonical, 'SKILL.md'),
    '---\nname: demo\ndescription: "Say hello"\n---\n# demo\n',
  );

  const directory = await inspectLayout({ skillPath: canonical });
  assert.equal(directory.kind, 'directory');
  assert.equal(directory.canonical, true);
  assert.equal(await readSkillBlurb(canonical), 'Say hello');

  const copyPath = join(root, '.cursor', 'skills', 'copied');
  await mkdir(copyPath, { recursive: true });
  const copied = await inspectLayout({ skillPath: copyPath });
  assert.equal(copied.kind, 'directory');
  assert.equal(copied.canonical, false);

  const linkDir = join(root, '.zed', 'skills');
  await mkdir(linkDir, { recursive: true });
  await symlink(canonical, join(linkDir, 'demo'), 'dir');
  const linked = await inspectLayout({ skillPath: join(linkDir, 'demo') });
  assert.equal(linked.kind, 'symlink');
  assert.equal(linked.canonical, false, 'an external link target is not a copy of nothing');
  assert.equal(linked.target, canonical);

  const missing = await inspectLayout({ skillPath: null });
  assert.equal(missing.kind, 'missing');
});

test('agent entries say what each agent directory holds for one skill', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-agents-'));
  const canonical = join(root, '.agents', 'skills', 'demo');
  await mkdir(canonical, { recursive: true });
  await mkdir(join(root, '.claude', 'skills'), { recursive: true });
  await symlink(canonical, join(root, '.claude', 'skills', 'demo'), 'dir');
  await mkdir(join(root, '.cursor', 'skills', 'demo'), { recursive: true });
  await mkdir(join(root, '.zed', 'skills'), { recursive: true });
  await symlink(join(root, 'gone'), join(root, '.zed', 'skills', 'demo'), 'dir');

  const wanted = new Set(['.claude/skills', '.cursor/skills', '.zed/skills', '.codex/skills']);
  const dirs = agentSkillDirs({ scope: 'project', projectPath: root }).filter((dir) => wanted.has(dir.agent));
  const entries = await scanAgentEntries({ skillPath: canonical, skillName: 'demo', dirs });
  const byAgent = new Map(entries.map((entry) => [entry.agent, entry]));

  assert.equal(byAgent.get('.claude/skills')?.kind, 'link');
  assert.equal(byAgent.get('.claude/skills')?.path, join(root, '.claude', 'skills', 'demo'));
  assert.equal(byAgent.get('.cursor/skills')?.kind, 'copy');
  assert.equal(byAgent.get('.zed/skills')?.kind, 'dangling');
  assert.equal(byAgent.get('.codex/skills')?.kind, 'missing');
  assert.equal(byAgent.get('.codex/skills')?.path, join(root, '.codex', 'skills', 'demo'));
});

test('only a two-level agent directory shares the canonical root', () => {
  assert.equal(sharesCanonicalRoot('.claude/skills'), true);
  assert.equal(sharesCanonicalRoot('.config/crush/skills'), false, 'the relative link would land outside the store');
});

test('a symlinked agent directory is a link, not a copy of nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-shared-'));
  const canonical = join(root, '.agents', 'skills', 'demo');
  await mkdir(canonical, { recursive: true });
  await mkdir(join(root, '.claude'), { recursive: true });
  await symlink(join(root, '.agents', 'skills'), join(root, '.claude', 'skills'), 'dir');

  const dirs = agentSkillDirs({ scope: 'project', projectPath: root }).filter((dir) => dir.agent === '.claude/skills');
  const [entry] = await scanAgentEntries({ skillPath: canonical, skillName: 'demo', dirs });
  assert.equal(entry?.kind, 'link');
  assert.equal(entry?.path, join(root, '.claude', 'skills', 'demo'));
});
