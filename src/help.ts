export interface KeyHelp {
  keys: string;
  label: string;
}

export const KEY_HELP: readonly KeyHelp[] = [
  { keys: 'j / k', label: 'Move' },
  { keys: 'f / tab', label: 'Cycle scope: all, global, each project' },
  { keys: '/', label: 'Filter by name or source' },
  { keys: 'r', label: 'Refresh' },
  { keys: 'c', label: 'Check updates again without leaving the list' },
  { keys: 'u', label: 'Update selected skill (or the marked ones); a lock tracked by git asks first' },
  { keys: 'U', label: 'Update every skill in view (no source is skipped; a tracked lock asks first)' },
  { keys: 'space', label: 'Mark / unmark, whole section on a header' },
  { keys: 'd', label: 'Remove marked (or selected) skills (confirm)' },
  { keys: 'a', label: 'Add a skill; on a plan or checklist, apply the chosen changes' },
  { keys: 'S', label: 'Sync a project with its declaration' },
  { keys: 'p', label: 'Consistency plan (dry run): promote orphans, decide conflicts' },
  { keys: 'v', label: 'Coverage: agent checklist for the selected skills' },
  { keys: 'space / enter', label: 'Plan: include a promote / open a conflict' },
  { keys: 'u / l / s', label: 'Conflict page: use upstream, use local copy, or skip' },
  { keys: 'esc', label: 'Back one screen (plan, checklist, diff)' },
  { keys: 'g', label: 'Edit project globs' },
  { keys: '[ / ]', label: 'Scroll the SKILL.md body' },
  { keys: 'l', label: 'Last command output (browse)' },
  { keys: '?', label: 'Help' },
  { keys: 'q', label: 'Quit' },
];

export const FOOTER =
  'j/k move  space mark  f scope  / filter  r refresh  c check  u/U update  d remove  a add  S sync  v cover  p plan  g globs  l log  ? help  q quit';

/** Meaning of the row colours, update mark and section lock marks (E2). */
export const MARK_HELP: readonly KeyHelp[] = [
  { keys: '🔒 green', label: 'section lock is committed in HEAD, worktree agrees' },
  { keys: '🔒 yellow', label: 'section lock is committed in HEAD, worktree differs' },
  { keys: '🔓 yellow', label: 'section lock has not been added to git yet' },
  { keys: '🔓 gray', label: 'section lock ignored by git, or outside any repo' },
  { keys: 'red', label: 'declared, not installed: in the lock or in a dependency' },
  { keys: 'yellow', label: 'dirty: uncommitted changes in the working tree' },
  { keys: 'gray', label: 'unknown: git could not tell' },
  { keys: '↑', label: 'upstream has a newer version' },
  { keys: '↑ yellow', label: 'updating it rewrites a lock that git tracks, so it asks first' },
  { keys: '⠋', label: 'the check has not answered this row yet' },
];
