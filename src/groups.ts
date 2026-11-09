import type { SkillRow } from './model.js';
import { shortenPath } from './text.js';

export interface SkillHeader {
  kind: 'header';
  id: string;
  label: string;
  /** Lock state of the directory. Kept off `label` so truncation can spare it. */
  lock: string;
}

export interface SkillItem {
  kind: 'skill';
  skill: SkillRow;
  skillIndex: number;
}

export type SkillListEntry = SkillHeader | SkillItem;

export function sectionLabel(skill: SkillRow, home?: string): string {
  if (skill.scope === 'global') return 'global';
  return skill.projectPath ? shortenPath(skill.projectPath, home) : 'project';
}

/** E2: a closed lock is committed, an open one lives only in the working tree. */
export function lockGlyph(state: SkillRow['lockState']): string {
  if (state === 'committed') return '🔒';
  if (state === 'working') return '🔓';
  return '';
}

export function groupSkills(skills: readonly SkillRow[], home?: string): SkillListEntry[] {
  const entries: SkillListEntry[] = [];
  let previous = '';
  for (let index = 0; index < skills.length; index += 1) {
    const skill = skills[index];
    if (!skill) continue;
    const key = skill.scope === 'global' ? 'global' : `project\0${skill.projectPath ?? ''}`;
    if (key !== previous) {
      entries.push({
        kind: 'header',
        id: `header:${key}`,
        label: sectionLabel(skill, home),
        lock: lockGlyph(skill.lockState),
      });
      previous = key;
    }
    entries.push({ kind: 'skill', skill, skillIndex: index });
  }
  return entries;
}

/** Skills under the header at `index`, so the list can show the section range. */
export function sectionSkills(entries: readonly SkillListEntry[], index: number): Set<string> {
  const ids = new Set<string>();
  if (entries[index]?.kind !== 'header') return ids;
  for (let next = index + 1; next < entries.length; next += 1) {
    const row = entries[next]!;
    if (row.kind !== 'skill') break;
    ids.add(row.skill.id);
  }
  return ids;
}

export function listWindow(entries: readonly SkillListEntry[], index: number, height: number): SkillListEntry[] {
  if (height <= 0 || entries.length === 0) return [];
  const focus = Math.max(0, Math.min(index, entries.length - 1));
  const maxStart = Math.max(0, entries.length - height);
  // A section header never scrolls away from its first skill.
  const anchor = entries[focus - 1]?.kind === 'header' ? focus - 1 : focus;
  let start = Math.max(0, Math.min(scrollStart(focus, entries.length, height), anchor, maxStart));
  if (focus >= start + height) start = Math.max(0, focus - height + 1);
  return entries.slice(start, start + height);
}

function scrollStart(selected: number, count: number, height: number): number {
  if (count <= height || height <= 0) return 0;
  const half = Math.floor(height / 2);
  return Math.max(0, Math.min(selected - half, count - height));
}
