import { lstat, readlink, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** What `skill.path` itself is. Fan-out to agents is a separate question (A5). */
export type LayoutKind = 'symlink' | 'directory' | 'missing';

export interface LayoutInfo {
  kind: LayoutKind;
  /** Raw `readlink` text when the skill path itself is a symlink. */
  target: string | null;
  /** True when the path sits in `<root>/.agents/skills/`, the store of record. */
  canonical: boolean;
}

/** What one agent directory holds for one skill (G2). */
export type AgentEntryKind = 'link' | 'copy' | 'missing' | 'dangling';

export interface AgentEntry {
  /** The agent skills directory, as listed in `AGENT_SKILL_DIRS`. */
  agent: string;
  /** Absolute path of the skill inside that directory, whether or not it exists. */
  path: string;
  kind: AgentEntryKind;
  /** Raw `readlink` text when the entry is a link. */
  target?: string;
}

/** One agent skills directory with the absolute path it has in a given scope. */
export interface AgentDir {
  agent: string;
  path: string;
}

/** What an absolute path holds. A link that does not resolve to a directory is `dangling`. */
export type PathKind = 'link' | 'directory' | 'missing' | 'dangling';

export interface PathProbe {
  kind: PathKind;
  target: string | null;
}

/** Every agent skill directory skilly knows about, project or global. */
export const AGENT_SKILL_DIRS = [
  '.claude/skills',
  '.cursor/skills',
  '.codex/skills',
  '.continue/skills',
  '.windsurf/skills',
  '.gemini/skills',
  '.opencode/skills',
  '.factory/skills',
  '.aider-desk/skills',
  '.augment/skills',
  '.codebuddy/skills',
  '.bob/skills',
  '.config/crush/skills',
  '.qoder/skills',
  '.qoder-cn/skills',
  '.zed/skills',
  '.kiro/skills',
  '.grok/skills',
  '.hermes/skills',
  '.devin/skills',
  '.config/pi/agent/skills',
];

/** Agent skill directories for one scope, with the root they sit under. */
export function agentSkillDirs(options: {
  scope: 'global' | 'project';
  projectPath: string | null;
  home?: string;
}): AgentDir[] {
  const root = options.scope === 'global' ? (options.home ?? homedir()) : options.projectPath;
  if (!root) return [];
  return AGENT_SKILL_DIRS.map((agent) => ({ agent, path: join(root, agent) }));
}

export interface LayoutLabelOptions {
  /** Absolute path of the symlink, so a relative readlink target can be resolved. */
  linkPath?: string | null;
  /** Project root the target may sit in. */
  projectPath?: string | null;
  home?: string;
}

/** D3: arrow targets are project-relative (`./x/y`) or home-relative (`~/x/y`), never raw absolute. */
export function formatLinkTarget(target: string, options: LayoutLabelOptions = {}): string {
  const home = resolve(options.home ?? homedir());
  const resolved = resolve(options.linkPath ? dirname(options.linkPath) : '.', target);
  const project = options.projectPath ? resolve(options.projectPath) : null;
  if (project && isInside(project, resolved)) return `./${toDisplay(relative(project, resolved))}`;
  return `~/${toDisplay(relative(home, resolved))}`;
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel);
}

function toDisplay(path: string): string {
  return path.split('\\').join('/');
}

export function layoutLabel(info: LayoutInfo, options: LayoutLabelOptions = {}): string {
  switch (info.kind) {
    case 'symlink':
      return info.target ? `symlink → ${formatLinkTarget(info.target, options)}` : 'symlink';
    case 'directory':
      return info.canonical ? 'directory (canonical)' : 'directory (copy)';
    case 'missing':
      return 'missing';
    default: {
      const unreachable: never = info.kind;
      return unreachable;
    }
  }
}

export function layoutHint(info: LayoutInfo): string | null {
  if (info.kind === 'directory' && !info.canonical) {
    return 'Copy on disk. Add again without --copy if you want symlink installs. skilly never passes --copy.';
  }
  return null;
}

function isCanonicalStore(skillPath: string): boolean {
  return skillPath.replace(/\\/g, '/').includes('/.agents/skills/');
}

export async function inspectLayout(options: { skillPath: string | null }): Promise<LayoutInfo> {
  const { skillPath } = options;
  if (!skillPath) return { kind: 'missing', target: null, canonical: false };

  const canonical = isCanonicalStore(skillPath);
  let stats;
  try {
    stats = await lstat(skillPath);
  } catch {
    return { kind: 'missing', target: null, canonical };
  }

  if (stats.isSymbolicLink()) {
    const target = await readlink(skillPath).catch(() => null);
    return { kind: 'symlink', target, canonical };
  }

  if (!stats.isDirectory()) return { kind: 'missing', target: null, canonical };
  return { kind: 'directory', target: null, canonical };
}

/** Read one absolute path without following a link. */
export async function probeSkillPath(path: string): Promise<PathProbe> {
  let stats;
  try {
    stats = await lstat(path);
  } catch {
    return { kind: 'missing', target: null };
  }

  if (stats.isSymbolicLink()) {
    const target = await readlink(path).catch(() => null);
    try {
      const resolved = await stat(path);
      if (resolved.isDirectory()) return { kind: 'link', target };
    } catch { /* the link points at nothing */ }
    return { kind: 'dangling', target };
  }

  if (stats.isDirectory()) return { kind: 'directory', target: null };
  return { kind: 'missing', target: null };
}

/**
 * One entry per agent directory: what that agent holds for this skill today.
 * The tally the old counts carried is derived by counting these.
 */
export async function scanAgentEntries(options: {
  skillPath: string | null;
  skillName: string;
  dirs: readonly AgentDir[];
  /** Filesystem read, injected so tests run against a synthetic tree. */
  probe?: (path: string) => Promise<PathProbe>;
}): Promise<AgentEntry[]> {
  const probe = options.probe ?? probeSkillPath;
  const names = candidateNames(options.skillPath, options.skillName);
  const self = options.skillPath ? resolve(options.skillPath) : null;
  const selfReal = options.skillPath ? await realPathOrNull(options.skillPath) : null;
  const entries: AgentEntry[] = [];
  for (const dir of options.dirs) {
    let entry: AgentEntry | null = null;
    for (const name of names) {
      const path = join(dir.path, name);
      const kind = await probe(path);
      if (kind.kind === 'missing') continue;
      entry = { agent: dir.agent, path, kind: kind.kind === 'directory' ? 'copy' : kind.kind };
      if (kind.target) entry.target = kind.target;
      // A symlinked agent directory can reach the same inode as the skill path:
      // the agent sees the skill through a link, so it is not a copy of anything.
      // The skill's own real directory stays a copy, because promoting it is the
      // orphan case (G10).
      const ownPath = self !== null && resolve(path) === self;
      if (entry.kind === 'copy' && !ownPath && selfReal && (await realPathOrNull(path)) === selfReal) {
        entry = { agent: dir.agent, path, kind: 'link' };
      }
      break;
    }
    entries.push(entry ?? { agent: dir.agent, path: join(dir.path, names[0] ?? options.skillName), kind: 'missing' });
  }
  return entries;
}

async function realPathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

/** The installed directory name: the last path segment, else the listed name. */
export function skillDirectoryName(skillPath: string | null, skillName: string): string {
  const base = skillPath ? basename(skillPath) : '';
  return base && base !== '.' && base !== '..' ? base : skillName;
}

/**
 * True when `../../.agents/skills/<name>` written inside this agent directory
 * lands on the canonical store: only a directory two levels below the scope
 * root does. Agents installed into their own base dir (G5) do not.
 */
export function sharesCanonicalRoot(agent: string): boolean {
  const parts = agent.split('/').filter((part) => part.length > 0 && part !== '.');
  return parts.length === 2;
}

function candidateNames(skillPath: string | null, skillName: string): string[] {
  const names = [skillDirectoryName(skillPath, skillName), skillName].filter((name) => name.length > 0);
  return [...new Set(names)];
}
