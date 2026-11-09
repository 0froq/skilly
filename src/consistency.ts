import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  probeSkillPath,
  scanAgentEntries,
  sharesCanonicalRoot,
  skillDirectoryName,
  type AgentDir,
  type PathProbe,
} from './layout.js';
import type { SkillRow } from './model.js';

/** A real copy in an agent directory that belongs in the canonical store (G10). */
export interface PromoteStep {
  skill: SkillRow;
  /** Agent directory holding the copy today. */
  from: string;
  /** Canonical path the copy moves to. */
  to: string;
}

/** A real directory in both places: the user decides which side wins (G11, G17). */
export interface ConflictStep {
  skill: SkillRow;
  agentPath: string;
  canonicalPath: string;
  /** True when an upstream source exists, so the upstream copy is the default answer. */
  hasSource: boolean;
}

/** A link that no longer resolves (G13), in an agent directory or the canonical store. */
export interface DanglingStep {
  skill: SkillRow;
  path: string;
}

export interface ConsistencyPlan {
  promotes: PromoteStep[];
  conflicts: ConflictStep[];
  dangling: DanglingStep[];
}

export interface ConsistencyOptions {
  /** Root for global rows. Injected so tests never read the real home. */
  home?: string;
  /** Filesystem read. Injected so tests run against a tmpdir. */
  probe?: (path: string) => Promise<PathProbe>;
}

/**
 * Restoring consistency only: promote orphans, report conflicts and dangling
 * links. It never adds a link for an agent that holds nothing for the skill,
 * because that would change coverage, which belongs to the coverage operation
 * (G12, G16). Nothing here writes.
 */
export async function planConsistency(
  skills: readonly SkillRow[],
  agentDirs: readonly AgentDir[],
  options: ConsistencyOptions = {},
): Promise<ConsistencyPlan> {
  const probe = options.probe ?? probeSkillPath;
  const home = options.home ?? homedir();
  const shared = agentDirs.filter((dir) => sharesCanonicalRoot(dir.agent));
  const plan: ConsistencyPlan = { promotes: [], conflicts: [], dangling: [] };
  const promoted = new Set<string>();

  for (const skill of skills) {
    const root = skill.scope === 'global' ? home : skill.projectPath;
    if (!root) continue;
    const name = skillDirectoryName(skill.path, skill.name);
    const canonicalPath = join(root, '.agents', 'skills', name);
    const canonical = await probe(canonicalPath);
    // A dangling canonical link is a dead install, not a promote target:
    // `lstat` succeeds on the link itself, so applying a promote would always
    // fail with "already exists". Report it once per skill and offer nothing.
    if (canonical.kind === 'dangling') {
      plan.dangling.push({ skill, path: canonicalPath });
      continue;
    }
    const entries = await scanAgentEntries({
      skillPath: skill.path,
      skillName: skill.name,
      dirs: shared,
      probe,
    });
    for (const entry of entries) {
      if (entry.kind === 'missing' || entry.kind === 'link') continue;
      if (entry.kind === 'dangling') {
        plan.dangling.push({ skill, path: entry.path });
        continue;
      }
      // A symlinked agent base dir reaches the same inode as the canonical
      // store. The pair is one copy, never a conflict (G9, G17).
      if (await sameRealPath(entry.path, canonicalPath)) continue;
      if (canonical.kind === 'directory' || canonical.kind === 'link') {
        plan.conflicts.push({ skill, agentPath: entry.path, canonicalPath, hasSource: skill.source !== null });
        continue;
      }
      // One promote per skill: a second copy in another agent dir is a conflict
      // once the first copy has landed in the canonical store (G9, G17).
      if (promoted.has(skill.id)) continue;
      plan.promotes.push({ skill, from: entry.path, to: canonicalPath });
      promoted.add(skill.id);
    }
  }
  return plan;
}

/** True when both paths name the same inode, or the same path when one is gone (G9, G17). */
export async function sameRealPath(a: string, b: string): Promise<boolean> {
  if (resolve(a) === resolve(b)) return true;
  try {
    const [realA, realB] = await Promise.all([realpath(a), realpath(b)]);
    return realA === realB;
  } catch {
    return false;
  }
}
