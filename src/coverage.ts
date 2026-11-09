import { resolve } from 'node:path';
import { sharesCanonicalRoot, skillDirectoryName, type AgentEntry } from './layout.js';
import type { SkillRow } from './model.js';

export interface CoverageCreate {
  agent: string;
  /** Path the link is written to. */
  path: string;
  /** Relative link target, `../../.agents/skills/<name>` (G13). */
  target: string;
}

export interface CoverageRemove {
  agent: string;
  /** Symlink to delete. The canonical skill is never touched. */
  path: string;
}

export interface CoveragePlan {
  create: CoverageCreate[];
  remove: CoverageRemove[];
}

/** The only link target skilly writes: relative, so it holds at both layers (G13). */
export function agentLinkTarget(name: string): string {
  return `../../.agents/skills/${name}`;
}

/**
 * The explicit coverage operation (G16): the desired agent set decides which
 * agents get a link and which links go. It never replaces a copy (that is
 * consistency, G9) and never rewrites a dangling link (G13).
 */
export function planCoverage(
  skill: SkillRow,
  agentEntries: readonly AgentEntry[],
  desiredAgents: readonly string[],
): CoveragePlan {
  const name = skillDirectoryName(skill.path, skill.name);
  const target = agentLinkTarget(name);
  const source = skill.path ? resolve(skill.path) : null;
  const desired = new Set(desiredAgents);
  const plan: CoveragePlan = { create: [], remove: [] };

  for (const entry of agentEntries) {
    if (!desired.has(entry.agent)) {
      if (entry.kind === 'link') plan.remove.push({ agent: entry.agent, path: entry.path });
      continue;
    }
    if (!sharesCanonicalRoot(entry.agent)) continue;
    if (entry.kind !== 'missing') continue;
    if (source && pathsOverlap(entry.path, source)) continue;
    plan.create.push({ agent: entry.agent, path: entry.path, target });
  }
  return plan;
}

/** True when one path is the other, or one contains the other. */
function pathsOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  return a.startsWith(b + '/') || b.startsWith(a + '/');
}
