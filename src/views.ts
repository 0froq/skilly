import { basename } from 'node:path';
import type { AgentEntryKind } from './layout.js';
import type { SkillRow, UpdateState } from './model.js';
import { shortenPath } from './text.js';

/** The detail-pane wording for the declaration, e.g. `lock (x18n skills-lock.json)`. */
export function declaredDetail(skill: SkillRow): string {
  switch (skill.declaredBy) {
    case 'package':
      return `package (${skill.source ? basename(skill.source) : skill.name})`;
    case 'lock': {
      if (skill.scope === 'global') return 'lock (~/.agents/.skill-lock.json)';
      const project = skill.projectPath ? basename(skill.projectPath) : 'project';
      return `lock (${project} skills-lock.json)`;
    }
    default:
      return 'no install info';
  }
}

/** The four inks a row can carry. Green, yellow, and red are git's own letters. */
export type RowColor = 'red' | 'yellow' | 'green' | 'gray';

/**
 * The row's ink: git's letters when the path is on disk, grey when a declaration
 * never made it there.
 *
 * A row with a path is coloured only by what git says about that path, so a
 * clean, untracked, or ignored install stays in the terminal's own ink. A row
 * with no path cannot be classified that way: it goes red when `removedSkills`
 * found a `D` record for its name (committed, then deleted), and grey otherwise
 * (declared, never committed, or ignored).
 */
export function healthColor(
  skill: Pick<SkillRow, 'status' | 'gitCode'>,
): RowColor | undefined {
  const tint = gitTint(skill.gitCode);
  if (skill.status === 'missing') return tint === 'red' ? 'red' : 'gray';
  return tint;
}

/** An update is not health, so it marks the name instead of colouring the row. */
export function updateMark(outdated: boolean): string {
  return outdated ? '↑' : '';
}

/**
 * The detail-pane update line: what a check would say, plus why an update is
 * refused (A1, A3). The lock that git already tracks stays frozen.
 */
const UPDATE_LABEL: Record<UpdateState, string> = {
  outdated: 'update available',
  current: 'up to date',
};

export function updateDetail(
  skill: Pick<SkillRow, 'source' | 'scope' | 'lockInHead'>,
  state: UpdateState | undefined,
  options: { checking?: boolean } = {},
): string {
  const label = state ? UPDATE_LABEL[state] : options.checking && skill.source ? 'checking…' : 'not checked';
  if (!skill.source) return `${label} · frozen: no upstream source`;
  // The lock note belongs to the moment the decision is made, not to every line.
  if (state === 'outdated' && skill.scope !== 'global' && skill.lockInHead) {
    return `${label} · rewrites skills-lock.json`;
  }
  return label;
}

/**
 * What `u` / `U` asks before an update rewrites a lock that git tracks (A3):
 * the file is committed, so the update leaves a change for the user to own.
 */
export function updateConfirmation(subject: string): string[] {
  return [
    `Update ${subject}? The install rewrites skills-lock.json, which git tracks.`,
    'Commit or restore the lock afterwards.  y update · n cancel',
  ];
}

/**
 * The install path in git's own words (E2): `??` untracked, `!!` ignored,
 * `A`/`M`/`MM`/`D` for a pending change, `clean` when it is committed and
 * unchanged, `—` when git said nothing about the path.
 *
 * A blank column becomes `_`, so `_D` (deleted in the worktree) and `D_`
 * (deleted in the index) stay distinguishable. Trimming both to `D` drops the
 * one bit the code is there to carry.
 */
export function gitCodeLabel(skill: Pick<SkillRow, 'gitCode'>): string {
  if (skill.gitCode === null) return '—';
  const code = skill.gitCode.replace(/ /g, '_');
  return code.length > 0 ? code : 'clean';
}

/**
 * Colour follows git's own letters, not a health verdict: `A` added, `M` or `R`
 * modified, `D` deleted, nothing for a clean, untracked, or ignored path.
 *
 * The worktree column wins over the index column, because the row shows what is
 * on disk: `AM` (added, then edited) reads as a modification and `MD` (edited,
 * then deleted) reads as a deletion. Git leaves a column blank when it has
 * nothing to say about that side, hence the fallback.
 */
export function gitTint(code: string | null): RowColor | undefined {
  if (!code) return undefined;
  const index = code[0] ?? ' ';
  const work = code[1] ?? ' ';
  const lead = work !== ' ' && work !== '?' && work !== '!' ? work : index;
  if (lead === 'D') return 'red';
  if (lead === 'A') return 'green';
  if (lead === 'M' || lead === 'R' || lead === 'C' || lead === 'U') return 'yellow';
  return undefined;
}

export function gitTrackedNote(skill: SkillRow): string | null {
  return skill.workspace === 'tracked' || skill.workspace === 'dirty'
    ? 'Tracked by git: this path is committed. Removing it changes the repository; git restore brings it back.'
    : null;
}

function whereLabel(skill: SkillRow): string {
  return skill.scope === 'global' ? 'global' : shortenPath(skill.projectPath ?? 'project');
}

/**
 * A1: the prompt names what comes back. The lock is written by every remove,
 * package/lock rows are restored by git plus a reinstall, and a row with no
 * upstream is gone for good. One sentence per part, so the footer can show each
 * on its own line instead of clipping the tail at 80 columns.
 */
export function removeConfirmationLines(targets: readonly SkillRow[]): string[] {
  if (targets.length === 0) return ['Nothing to remove.'];
  const plural = targets.length > 1;
  const lockRows = targets.filter((skill) => skill.declaredBy === 'package' || skill.declaredBy === 'lock');
  const noSource = targets.some((skill) => !skill.source);
  const tracked = targets.some((skill) => skill.workspace === 'tracked' || skill.workspace === 'dirty');
  const parts: string[] = [];
  if (plural) {
    parts.push(`Remove ${targets.length} skills?`);
  } else {
    const first = targets[0]!;
    parts.push(`Remove ${first.name} from ${whereLabel(first)}?`);
  }
  if (lockRows.length > 0) {
    parts.push(`${plural ? 'This changes' : 'Changes'} skills-lock.json; git restore plus a reinstall brings it back.`);
  }
  if (noSource) {
    parts.push('No upstream source — this is gone for good.');
  }
  if (tracked) {
    parts.push('The path is committed to git; removing it changes the repository.');
  }
  parts.push('y remove · n cancel');
  return parts;
}

/** The same prompt as a single line; the footer renders the lines instead. */
export function removeConfirmation(targets: readonly SkillRow[]): string {
  return removeConfirmationLines(targets).join(' ');
}

/** One agent row in the coverage checklist, summarising every selected skill. */
export function agentStateLabel(states: readonly AgentEntryKind[]): string {
  if (states.length === 0) return 'missing';
  const counts = new Map<AgentEntryKind, number>();
  for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1);
  if (counts.size === 1) return states[0] ?? 'missing';
  const parts = [...counts.entries()].map(([state, count]) => `${state} ${count}`);
  return `mixed (${parts.join(', ')})`;
}

export function agentStateColor(states: readonly AgentEntryKind[]): 'green' | 'yellow' | 'red' | 'gray' {
  if (states.length > 0 && states.every((state) => state === 'link')) return 'green';
  if (states.some((state) => state === 'dangling')) return 'red';
  if (states.some((state) => state === 'copy')) return 'yellow';
  if (states.length > 0 && states.every((state) => state === 'missing')) return 'gray';
  return 'gray';
}

export function promoteKey(skill: SkillRow, from: string): string {
  return `${skill.id}\0${from}`;
}

export function conflictKey(skill: SkillRow, agentPath: string): string {
  return `${skill.id}\0${agentPath}`;
}
