import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  declaredPackages,
  findInstalledPackage,
  readDeclaredPackageSkills,
  skillKey,
} from './packages.js';

async function write(path: string, text: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, text);
}

async function packageAt(root: string, name: string, pkg: object): Promise<string> {
  const dir = join(root, 'node_modules', name);
  await write(join(dir, 'package.json'), JSON.stringify(pkg));
  return dir;
}

test('skillKey matches the way the skills CLI names skills', () => {
  assert.equal(skillKey('Writing Plans'), 'writing-plans');
  assert.equal(skillKey('@scope/Name'), 'scope-name');
  assert.equal(skillKey('a.b_c'), 'a.b_c');
});

test('declaredPackages reads dependency fields plus npm: skill entries', () => {
  const names = declaredPackages({
    dependencies: { one: '1.0.0' },
    devDependencies: { two: '1.0.0' },
    optionalDependencies: { three: '1.0.0' },
    peerDependencies: { four: '1.0.0' },
    skills: ['npm:five', { source: 'npm:six' }, 'owner/repo', 7],
  });
  assert.deepEqual(names.sort(), ['five', 'four', 'one', 'six', 'three', 'two']);
});

test('findInstalledPackage walks up to the nearest node_modules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-packages-'));
  await packageAt(root, 'demo', { name: 'demo' });
  assert.equal(findInstalledPackage(join(root, 'packages', 'app'), 'demo'), join(root, 'node_modules', 'demo'));
  assert.equal(findInstalledPackage(root, 'absent'), null);
});

test('readDeclaredPackageSkills finds skills in a dependency', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-packages-'));
  const pkg = await packageAt(root, '@scope/cli', { name: '@scope/cli', version: '0.1.6' });
  await write(join(pkg, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: A\n---\n');
  await write(join(pkg, 'skills', 'Beta Two', 'SKILL.md'), '---\ndescription: no name\n---\n');
  await write(join(pkg, 'skills', 'not-a-skill', 'README.md'), '# nope\n');
  await write(join(pkg, 'dist', 'skills', 'gamma', 'SKILL.md'), '---\nname: gamma\n---\n');
  await write(join(root, 'package.json'), JSON.stringify({ dependencies: { '@scope/cli': '0.1.6' } }));

  const skills = await readDeclaredPackageSkills(root);
  assert.deepEqual(
    skills
      .map((skill) => [skill.name, skill.packageName, skill.version, skill.skillPath] as const)
      .sort((a, b) => (a[3] < b[3] ? -1 : 1)),
    [
      ['gamma', '@scope/cli', '0.1.6', 'dist/skills/gamma/SKILL.md'],
      ['Beta Two', '@scope/cli', '0.1.6', 'skills/Beta Two/SKILL.md'],
      ['alpha', '@scope/cli', '0.1.6', 'skills/alpha/SKILL.md'],
    ],
  );
});

test('a root SKILL.md wins over the skills folder, as upstream does', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-packages-'));
  const pkg = await packageAt(root, 'solo', { name: 'solo', version: '2.0.0' });
  await write(join(pkg, 'SKILL.md'), '---\nname: solo\n---\n');
  await write(join(pkg, 'skills', 'ignored', 'SKILL.md'), '---\nname: ignored\n---\n');
  await write(join(root, 'package.json'), JSON.stringify({ devDependencies: { solo: '2.0.0' } }));

  assert.deepEqual(
    (await readDeclaredPackageSkills(root)).map((skill) => skill.skillPath),
    ['SKILL.md'],
  );
});

test('a skills field can name a package that is not a dependency', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-packages-'));
  const pkg = await packageAt(root, 'extra', { name: 'extra', version: '3.1.0' });
  await write(join(pkg, 'skills', 'delta', 'SKILL.md'), '---\nname: delta\n---\n');
  await write(join(root, 'package.json'), JSON.stringify({ skills: ['npm:extra'] }));

  assert.deepEqual(
    (await readDeclaredPackageSkills(root)).map((skill) => skill.name),
    ['delta'],
  );
});

test('a dependency that ships no skill declares nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-packages-'));
  await packageAt(root, 'plain', { name: 'plain', version: '1.0.0' });
  await write(join(root, 'package.json'), JSON.stringify({ dependencies: { plain: '1.0.0', gone: '1.0.0' } }));

  assert.deepEqual(await readDeclaredPackageSkills(root), []);
});

test('no package.json declares nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skilly-packages-'));
  assert.deepEqual(await readDeclaredPackageSkills(root), []);
});
