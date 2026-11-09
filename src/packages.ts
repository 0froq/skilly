import { existsSync } from 'node:fs';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** One skill a dependency ships, whether or not it is installed (I1). */
export interface DeclaredPackageSkill {
  name: string;
  packageName: string;
  version: string | null;
  skillPath: string;
}

interface PackageJson {
  name?: string;
  version?: string;
  skills?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

/** Where the skills CLI looks inside a package, in its order. */
const SKILL_DIRS = ['skills', 'dist/skills'] as const;

const NPM_PREFIX = 'npm:';

/** The skills CLI lower-cases and slugifies names before it matches them. */
export function skillKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, '-')
    .replace(/^[.\-]+|[.\-]+$/g, '')
    .slice(0, 255);
}

/**
 * Names of the packages a project declares, from its dependency fields plus
 * `skills: ["npm:<pkg>"]` entries, which need not also be dependencies.
 */
export function declaredPackages(pkg: PackageJson): string[] {
  const names = new Set<string>();
  for (const field of DEPENDENCY_FIELDS) {
    for (const name of Object.keys(pkg[field] ?? {})) names.add(name);
  }
  const field = pkg.skills;
  if (Array.isArray(field)) {
    for (const entry of field) {
      const source = typeof entry === 'string' ? entry : (entry as { source?: unknown }).source;
      if (typeof source !== 'string' || !source.startsWith(NPM_PREFIX)) continue;
      const name = source.slice(NPM_PREFIX.length).trim();
      if (name.length > 0) names.add(name);
    }
  }
  return [...names];
}

/** Resolve `node_modules/<name>` the way node does, walking up from `from`. */
export function findInstalledPackage(from: string, name: string): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dirname(dir) === dir) return null;
  }
}

async function readPackageJson(dir: string): Promise<PackageJson | null> {
  try {
    return JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as PackageJson;
  } catch {
    return null;
  }
}

function hasSkillMd(dir: string): boolean {
  return existsSync(join(dir, 'SKILL.md'));
}

/** A skill's own name from SKILL.md frontmatter, falling back to its folder. */
async function readDeclaredName(skillDir: string): Promise<string | null> {
  let text: string;
  try {
    text = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
  } catch {
    return null;
  }
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  const raw = front.match(/^name:\s*(.+)$/m)?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
  if (raw && raw.length > 0) return raw;
  return basename(skillDir);
}

async function discoverPackageSkills(
  pkgDir: string,
  packageName: string,
  version: string | null,
): Promise<DeclaredPackageSkill[]> {
  if (hasSkillMd(pkgDir)) {
    const name = await readDeclaredName(pkgDir);
    return name ? [{ name, packageName, version, skillPath: 'SKILL.md' }] : [];
  }
  const found: DeclaredPackageSkill[] = [];
  for (const sub of SKILL_DIRS) {
    const entries = await readdir(join(pkgDir, sub), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = join(pkgDir, sub, entry.name);
      if (!hasSkillMd(dir)) continue;
      const name = await readDeclaredName(dir);
      if (name) found.push({ name, packageName, version, skillPath: `${sub}/${entry.name}/SKILL.md` });
    }
  }
  return found;
}

/**
 * Skills the project's dependencies declare, installed or not. Reads what
 * `npx skills experimental_sync` would scan, minus workspace recursion.
 */
export async function readDeclaredPackageSkills(projectPath: string): Promise<DeclaredPackageSkill[]> {
  const pkg = await readPackageJson(projectPath);
  if (!pkg) return [];
  const found: DeclaredPackageSkill[] = [];
  const seenDirs = new Set<string>();
  const seenNames = new Set<string>();
  for (const packageName of declaredPackages(pkg)) {
    const dir = findInstalledPackage(projectPath, packageName);
    if (!dir) continue;
    const key = await realpath(dir).catch(() => dir);
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    const installed = await readPackageJson(dir);
    for (const skill of await discoverPackageSkills(dir, packageName, installed?.version ?? null)) {
      const nameKey = skillKey(skill.name);
      if (seenNames.has(nameKey)) continue;
      seenNames.add(nameKey);
      found.push(skill);
    }
  }
  return found;
}

/**
 * True when the project's packages declare skills, either by shipping them or
 * through the `skills` field. That is what `experimental_sync` can install.
 */
export async function projectDeclaresSkills(projectPath: string): Promise<boolean> {
  const pkg = await readPackageJson(projectPath);
  if (!pkg) return false;
  if (Array.isArray(pkg.skills) && pkg.skills.length > 0) return true;
  return (await readDeclaredPackageSkills(projectPath)).length > 0;
}
