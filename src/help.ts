export interface KeyHelp {
  keys: string;
  label: string;
}

export const KEY_HELP: readonly KeyHelp[] = [
  { keys: 'j / k', label: 'Move' },
  { keys: 'f / tab', label: 'Cycle scope: all, global, each project' },
  { keys: '/', label: 'Filter by name or source' },
  { keys: 'r', label: 'Refresh' },
  { keys: 'c', label: 'Check updates' },
  { keys: 'u', label: 'Update selected skill (needs a source; never rewrites a lock committed in HEAD)' },
  { keys: 'U', label: 'Update all updatable skills in view (no source or lock committed in HEAD are skipped)' },
  { keys: 'space', label: 'Mark / unmark, whole section on a header' },
  { keys: 'd', label: 'Remove marked (or selected) skills (confirm)' },
  { keys: 'a', label: 'Add a skill; on a plan or checklist, apply the chosen changes' },
  { keys: 'S', label: 'Sync a project with its declaration' },
  { keys: 'p', label: 'Check screen: consistency plan (dry run)' },
  { keys: 'v', label: 'Coverage: agent checklist for the selected skills' },
  { keys: 'space / enter', label: 'Plan: include a promote / open a conflict' },
  { keys: 'u / l / s', label: 'Conflict page: use upstream, use local copy, or skip' },
  { keys: 'esc', label: 'Back one screen (check, plan, checklist, diff)' },
  { keys: 'g', label: 'Edit project globs' },
  { keys: '[ / ]', label: 'Scroll the SKILL.md body' },
  { keys: 'l', label: 'Last command output (browse)' },
  { keys: '?', label: 'Help' },
  { keys: 'q', label: 'Quit' },
];

export const FOOTER =
  'j/k move  space mark  f scope  / filter  r refresh  c check  u/U update  d remove  a add  S sync  v cover  p plan  g globs  l log  ? help  q quit';

/** Meaning of the row glyphs, colours and section lock marks (E2). */
export const MARK_HELP: readonly KeyHelp[] = [
  { keys: '●', label: 'package: version pinned by a dependency tree' },
  { keys: '○', label: 'lock: version pinned by skills-lock.json' },
  { keys: '·', label: 'no install information' },
  { keys: '⚿', label: 'section lock is committed in HEAD' },
  { keys: '⚿̸', label: 'section lock exists only in the working tree' },
  { keys: 'red', label: 'missing on disk' },
  { keys: 'magenta', label: 'upstream has a newer version' },
  { keys: 'yellow', label: 'workspace=dirty, or a space mark' },
  { keys: 'gray', label: 'status unknown' },
];
