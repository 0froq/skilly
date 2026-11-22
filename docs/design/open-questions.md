# Open design questions

Scope has three first-class tracks, none of them optional:

1. keep a lock change out of a commit (restore, preflight, hook)
2. keep every agent directory in sync with the canonical install
3. promote single-agent orphans into the canonical store

Unresolved items from the data-model discussion. Design is not done until every
item here has a decision. Status: `open` = needs a call, `settled` = decided and
recorded, `dropped` = decided against.

## A. Data model: layer

- **A1 (settled).** Drop `layer`. Two fields replace it: `declaredBy
  ('package' | 'lock' | 'none')` and the existing `workspace`. Action rules:
  - **update** needs a `source`. A project row whose lock is in HEAD gets no
    update entry, because updating rewrites a pinned, committed lock. Global
    rows keep the entry (A1b).
  - **remove** is always allowed, with the confirmation matched to what comes
    back. `package` and `lock` rows warn that the lock changes and that
    `git restore` plus a reinstall brings them back. `none` rows get the
    strongest prompt: no upstream, gone for good. `workspace === 'tracked'`
    adds a note that the path is committed.
  - both operations write the lock (verified: `removeSkillFromLock` deletes the
    entry and calls `writeSkillLock`). The real difference is that a remove is
    undone by restore plus install, while an update leaves content on the new
    version.
  - this contradicts today's `isUpdatable()`, which looks only at `status` and
    offers updates for all 85 rows.
  - final shape: `declaredBy?: 'package' | 'lock'`. Absent means no install
    information at all (repo-committed or hand-copied). `source` is read fresh
    every time and never cached on the row (C10).
- **A1b (settled).** The pin objection only covers a lock inside a repo. The
  global lock `~/.agents/.skill-lock.json` sits outside every repo, so global
  rows keep their update entry.
- **A2 (settled, narrowed by A1).** `repo` rows stay visible: zed /
  zed-i18n-lens commit `.agents/skills/*` upstream, 5 real rows today. skilly
  never rewrites their content, and `restore` is how they get fixed. That is a
  read/restore bias, not a delete ban. A1 settles that remove is always
  allowed, so a tracked row can be removed, and the confirmation states plainly
  that the deletion changes a committed path. The old `layer: 'repo'` value is
  gone with A1; `workspace: 'tracked'` carries the same fact now.
- **A3 (settled by A1).** The 64 github installs and the hand-written ones are
  separated by `declaredBy`, so the mixed `local` bucket is gone.
- **A4 (settled).** When `status` (skills CLI) and `workspace` (git) disagree,
  `workspace` wins. Live example: zed rows report `status=untracked` with
  `workspace=tracked`.
- **A5 (settled).** Drop `copy` and `mixed` from `LayoutKind`. Kind describes
  `skill.path` alone: `symlink | directory | missing`. Whether that path sits in
  the canonical store becomes a separate boolean (prefix `/.agents/skills/`). An
  external symlink target is no longer reported as `directory (copy)`, a copy of
  nothing.

## B. Declaration axis

- **B1 (settled by measurement).** Declaration is read from two files, in this
  order: `package.json` dependencies that ship a skills directory, then the
  `skills-lock.json` entries. `skills-npm.config.ts` is not parsed (it is TS);
  its generated lock is what gets read instead. Measured on the real machine,
  every project row resolves to exactly one source and nothing overlaps:

  ```
  (global)                     cfg=- pkg=- lockWs=- lockHead=-   6 skills   none=6
  ~/code/0froq/ghfs            cfg=- pkg=y lockWs=y lockHead=-   3 skills   package=3
  ~/code/0froq/lake-warming    cfg=- pkg=- lockWs=y lockHead=y  12 skills   lock=12
  ~/code/0froq/pulls.review    cfg=y pkg=- lockWs=y lockHead=y  29 skills   package=3 lock=26
  ~/code/0froq/x18n            cfg=- pkg=- lockWs=y lockHead=y  30 skills   package=4 lock=26
  ```

  Total: `package=10`, `lock=64`, `none=6`. Correction: the global layer has
  its own lock at `~/.agents/.skill-lock.json`, missed in the first pass. All
  six global rows are in it and all six carry a `source`. Corrected total:
  `package=10`, `lock=70`, `none=0`.
- **B2 (settled).** `declaredBy?: 'package' | 'lock'`, absent meaning no install
  information at all (matches A1). Which install commands a sync runs is not
  stored on a row either: `performSync` probes the project per call (entries in
  the lock on disk, and whether dependencies ship skills) and picks from there
  (C4). Reading it fresh is the same rule as C10, so there is no `lockSource`
  field. `skills-npm.config.ts` is no longer a signal: pulls.review carries one
  while the `skills-npm` package is not even installed.
- **B3 (settled, restated again).** Update is gated by one thing: a `source`
  must exist, otherwise there is nothing to pull from. The second gate is gone.
  A project row whose lock is in HEAD used to get no update entry at all, and
  that filter also threw the row's check answer away, so upstream said
  `has an update` while the row said `not checked`. Now every row keeps its
  arrow, the arrow on such a row is yellow, and `u` / `U` ask one question
  before they run: the install rewrites `skills-lock.json`, a file git tracks,
  so the run ends with a lock change the user commits or restores. A global row
  asks nothing, since that lock lives outside every repo (A1b).
- **B4 (settled).** A lock that exists only in the working tree is not a
  declaration. `ghfs` is the exact case: `lockWs=y lockHead=-`. Its rows are
  declared by `package.json`, and the untracked lock is what preflight restores
  or excludes.
- **B5 (settled by reading the CLI source).** The full `sourceType` set is
  `github`, `git`, `gitlab`, `local`, `node_modules`, `well-known`. So a skill
  reaches a project through: a GitHub repo, any other git URL, a GitLab repo, a
  local path, an npm package that ships a `skills/` directory, or a well-known
  endpoint (the skills.sh style page). The skills-npm mechanism is not a seventh
  source, it is the `node_modules` source plus a generated lock.

## C. Lock baseline

- **C1 (settled).** Writing the lock is normal, not forbidden. The global lock
  is written by any install. A project lock is written whenever the CLI installs
  or removes inside that project, because the lock is the CLI's own output.
  What skilly does not do is hand-write entries. So the rule is about who
  produces the write: through `npx skills`, fine; invented by skilly, never.
  Drift detection stays with preflight regardless of who caused it.
- **C2 (settled).** No persistent lock-drift row in the TUI. Preflight output
  and a post-action log line are enough.
- **C3 (settled with a caveat).** Two hook modes, chosen by the user:
  `strict` exits non-zero on a staged lock or install-root path, `warn` prints a
  loud line and lets the commit through. The mode is baked into the generated
  `.git/hooks/pre-commit`, so no sidecar state is needed. Prompt for the mode
  once per project, on the first action that can dirty a lock.
  Caveat measured below in C6: three of the four real projects already carry an
  uncommitted lock change, so `strict` will fire on nearly every commit there.
- **C6 (settled).** `skilly ignore` stays, but as a low-presence escape hatch,
  not a recommendation. Default is `--dry-run`; writing needs an explicit
  `--write`. Its help and `--help` text say the user should use `.gitignore`
  instead and that this only writes a local, untracked `.git/info/exclude`
  block. The ghfs exclude entry written by an earlier `preflight --fix` is
  reverted, repo back to its original untracked state.
- **C7 (settled).** `preflight` restores only. It never writes an exclude
  block. Excluding is reachable only through the explicit
  `skilly ignore --write`. Consequence: `PreflightAction` loses its `exclude`
  member and `preflight --fix` stops touching `.git/info/exclude`.
- **C4 (settled, restated).** `S` sync does not touch git. It runs the install
  commands that make the disk match what the scope declares: `experimental_install`
  when a lock on disk has entries, `experimental_sync` when the project's
  dependencies ship skills, both when both apply. Restoring the working-tree
  lock to HEAD belongs to `preflight` (C7) alone; one destructive git write should
  not have two entry points, and `S` sits next to `v` and `p` on the list, where a
  mistyped key is easy. Writing the lock stays consistent with C1.
- **C5 (note).** Why update is gated while install and remove are not: adding or
  removing an entry changes the set, updating replaces an existing version
  commitment. Only the second conflicts with someone else's pin.
- **C8 (settled).** The CLI has no rebuild command. Its full command set is
  `find search init experimental_install install add use remove rm sync
  experimental_sync list ls check update upgrade`. The lock is written only as a
  side effect of `add`, `remove` and `update`, plus whatever the install
  commands write. Pruning lives in `experimental_sync`, not in
  `experimental_install`: sync removes the entries it installed itself once no
  dependency provides them any more (`pruneStaleSkills`, skipped under
  `--no-cleanup`), while install only adds what the lock pins and never removes.
  Entries installed by `skills add` are left alone by both. So a deleted lock is
  rebuilt by re-adding from a known source, not by a repair command.
- **C9 (settled, reframes the goal).** The original purpose of skilly is
  preventing lock changes from entering a commit. Restoring the working-tree
  lock to HEAD is the feature. Anything about declarations is presentation and
  update eligibility, not the core.
- **C10 (settled).** Losing the lock loses the declaration info, and that is
  accepted, the same way deleting `pnpm-lock.yaml` loses the resolved tree.
  Consequence for A: `source` must be read fresh, never cached on a row, so a
  locked and an unlocked skill cannot drift into different risk levels while
  the UI stays stale.

## D. Layout

- **D1 (settled).** No `origin` / `fanout` fields, and no layout row on screen.
  `P` means sync linked a package into the store, so an installed package row is
  a symlink by construction; `L` means `skills add` copied the skill, so it is a
  canonical directory; a path that is gone is already a red row with no path.
  Nothing is left for the pane to say. `inspectLayout()` survives as internal
  data that removal reads, never as display.
- **D2 (dropped).** The `origin: canonical | self-link | copy` proposal mixed
  disk shape with fan-out and install root. Replaced by D1.
- **D3 (dropped).** Formatting a link target project-relative (`./x/y`) or
  home-relative (`~/x/y`) went with the layout row. No screen shows a target
  now, so `formatLinkTarget()` is gone rather than parked unused.

## G. Agent coverage

- **G1 (settled).** Coverage is managed by an explicit operation (G16), not by
  one that only restores consistency (G12). A skill in `.agents/` today being
  invisible to an agent adopted tomorrow is real, but fixing it is a coverage
  change the user asks for, never a side effect.
- **G2 (settled).** `scanAgentEntries()` returns entries, not totals:
  `{ agent, kind: 'link' | 'copy' | 'missing' | 'dangling', target? }[]` for one
  skill. Both the coverage checklist (G16) and consistency plan (G12) read that
  one shape, and the tally is derived by counting it.
- **G3 (settled, premise corrected twice).** No "should have" field and no
  implicit mirroring. `.agents/skills/*` is the store of record. Which agents
  see a given skill is decided only by the explicit coverage operation (G16).
  The G7 probe still matters: a fresh single-agent install copies straight into
  that agent's directory and never creates `.agents/skills/x`, so `.agents` is
  the canonical set only after a promote or a multi-agent install.
- **G4 (superseded by G16).** Exceptions are modelled by the coverage
  operation, not by a `reinstall for` shortcut. The user picks the agent set per
  skill, in the UI.
- **G5 (settled).** Symlink is the only mode skilly writes. The CLI's own source
  uses `installMode = options.mode ?? "symlink"`, and `copy` appears only when
  `--copy` is passed or as the single-agent shortcut. Two special cases: the
  `eve` agent installs into its own base dir instead of the shared canonical
  dir, and a canonical entry may itself be a symlink pointing outside the repo
  (as the CindyGlobal entries do), which is fine as long as it resolves to a
  directory.
- **G6 (settled, measured).** CLI capabilities on record: `add <pkg> -a
  <agents>` with an explicit list (`*` for all), `remove`, `update`,
  `list --json`, `experimental_install [--force]` restoring from the lock, and
  `experimental_sync` which only mirrors node_modules. No rebuild command (C8).
  skilly needs none of them for consistency or coverage, since both are pure
  filesystem work on symlinks.
- **G7 (settled by experiment).** `add` is not idempotent and cannot serve as
  the reconcile tool. Probe in `/tmp/skilly-probe`, isolated `HOME`:
  - a fresh single-agent install writes a real copy to `.claude/skills/x` and no
    `.agents/skills/x` at all
  - adding a second agent rewrites it into `.agents/skills/x` plus one symlink
    per agent, and moves the earlier copy onto that canonical form
  - a local edit appended to `SKILL.md` is wiped by the re-run, hash returns to
    the upstream value
  - re-running with a single agent on an existing canonical install turns the
    old symlink into an independent copy, leaving the canonical orphaned (two
    different inodes, two independent contents)
  - the `agents` array in the JSON output lists agents that have no directory on
    disk, because the agent's home dir was absent
- **G8 (settled, narrowed by G14).** Restoring consistency is done by skilly,
  not by the CLI. It replaces a real directory with a symlink and promotes
  orphans. It never adds a link for an agent that has nothing for that skill,
  because that would change coverage, which belongs to G16. No network, no
  content rewrite, `SKILL.md` and the lock stay untouched. Write boundary:
  install root, `skills-lock.json`, plus symlinks inside known agent
  directories.
- **G9 (settled).** A real directory sitting in an agent dir is removed and
  replaced with a symlink, behind a confirmation naming the skill and the
  directory, e.g. `x is already installed as a copy in .claude, replace it with
  a link`. The copy is what gets deleted, never the canonical.
- **G10 (settled).** Orphans get promoted. `.agents` is the universal layer, so
  a skill that lives only as a real copy in an agent dir moves into
  `.agents/skills/x` (rename first, copy plus delete as the cross-device
  fallback) and the original spot becomes a symlink.
- **G11 (settled, refined by G17).** When a skill exists as a real directory in
  both `.agents/skills/x` and an agent dir, the upstream copy is the default
  answer, since the upstream repo is the source of truth. It is never applied
  silently: the user sees the diff and confirms, and can pick the local side
  instead (G17).
- **G12 (settled).** One entry point for consistency, and it never touches
  coverage. `CheckScreen` gains a consistency block, one key opens a plan page
  with two groups: `promote orphans` and `conflicts, need a decision`. There is
  no link-gap group. Both groups get a dry-run preview and neither runs as a
  side effect of refresh.
- **G13 (settled).** Symlinks are written relative: `../../.agents/skills/x`,
  which resolves correctly at both the home and the project layer because
  `skills/` sits at the same depth under each agent dir. Guards: skip
  `pathsOverlap` self-links, refuse a target that already exists as a real
  directory (that is a conflict, G17), skip agents that do not share the
  canonical dir such as `eve`, and report dangling links instead of silently
  rewriting them.
- **G14 (settled).** Scope follows the current selection, the same rule as
  remove and check. Select the global section and the whole global set is in
  scope, `space`-marked rows narrow it. The goal is only that
  `.agents/skills` is the store of record. This operation never decides which
  agents a skill is installed into.
- **G15 (dropped, answered by G14 plus G16).** Consistency does not fill gaps.
  Coverage gaps are the coverage operation's job.
- **G16 (settled, second top-level operation).** Coverage management, separate
  from consistency. On one or many selected skills, the user opens an agent
  checklist showing the current state per known agent, ticks the desired set,
  and applies. Removed agents lose their symlink only, the canonical skill is
  never touched. Added agents get `../../.agents/skills/x`. If the canonical is
  missing when an agent gets ticked, that is a promote first, reported as such.
  This is the only operation that changes which agents see a skill.
- **G17 (settled).** Conflicts during consistency show a diff and let the user
  choose. Options are the upstream copy when a source exists, or a side-by-side
  diff view to pick either side. Never silent.

## E. UI

- **E1 (settled).** The detail pane drops the `scope` row. The tree already
  groups by global and project.
- **E2 (settled).** One channel per question, and the list carries only two of
  them.
  - Section header carries the lock state, as one glyph and one colour, each
    answering one question. The glyph is about HEAD: `🔒` when
    `skills-lock.json` is committed, `🔓` when it is not, nothing when the scope
    has no lock. The colour is about the worktree: green committed and clean,
    yellow still to be added or committed, grey ignored by git or in a project
    with no repo at all. A global lock belongs to no repo, so it keeps the
    terminal's own ink. The mark is a separate field on the header entry, so a
    long path clips itself and the lock survives. The section detail repeats the
    lock's porcelain code on a `lock` line, the way the pane prints a skill's.
  - Colour speaks git's own letters. `gitTint` maps the porcelain code: `A`
    green, `M`/`R`/`C`/`U` yellow, `D` red, and a clean, `??`, or `!!` path
    uncoloured. A two-column code reads by its worktree half, since the row shows
    what is on disk: `AM` is yellow and `MD` is red. `status` still speaks about
    the lock entry and never about git, so it no longer decides the ink.
    Selection is a background plus a green left bar; `space` and the open
    section are a dim left bar.
  - No declaration glyph on the row. `declaredBy` is a fact the pane states in
    one line (`declared`), and the list keeps no column for it.
  - Update state is a `↑` in the list's left gutter (column five, where the
    dropped `P`/`L` glyphs used to sit), not a colour. A row keeps one empty
    cell there when it is current, so names line up.
  - Git state reaches the list as a mark, never as a colour: a path git already
    tracks and now sees drift prints its porcelain code at the end of the row
    (`M`, `MM`, `UU`). Untracked (`??`) and ignored (`!!`) stay silent, because
    an install path that is not committed is the expected state (C9) and marking
    it would turn the normal case into noise. The mark keeps a fixed two-cell
    slot, so every name ends on the same column whether the row has a code or
    not. The detail pane still spells one `git` line in the same vocabulary:
    the code as `git status` prints it, `clean` when the path is committed and
    unchanged, `—` when git said nothing about it. No skilly word for any of it,
    and a read-only note when the path is committed.
- **E3 (settled).** `statusMark()` and `declaredGlyph()` are both gone from
  `groups.ts` / `views.ts` with their tests. The section mark (`🔒` / `🔓`) comes
  from `lockGlyph()` and is a separate channel.
- **E4 (settled).** The update check runs on entry, not on request. Once the
  first scan starts, so does the check: `refreshAll` reports the discovered
  projects through `onProjects`, and `startCheck` walks those directories
  beside the listing instead of after it. The check needs directories, and the
  listing needs nothing from the check, so serialising them only delayed the
  arrows. It keeps the browse screen and writes `Checking updates…
  <answered>/<rows>` into the notice line.
  The run never sets `phase`, so it cannot steal the screen from a filter or a
  confirmation, and it writes its final notice only while the notice is still
  its own string, so whatever the user did meanwhile wins. `c` re-runs exactly
  the same thing, which is why the check screen and `phase: 'check'` are gone:
  the list is already the progress display, with a spinner per unanswered row.
  The `p` plan moved to the browse screen with them.
  - Facts land per scope, not at the end: each answered scope writes its
    `updates` entries straight away, so the global rows get their arrows while
    the project scopes are still running. Waiting for the whole sweep made a
    20-project workspace look unchecked for two minutes.
  - Inside a scope, facts land per source. Upstream fetches one source per
    group of skills and prints `↑ <name> has an update` as each group answers,
    so `onChunk` (with a line buffer, because a chunk can cut a line in half)
    calls `markOutdated` and that row drops its spinner on the spot. The rest
    keep spinning, which is why the counter counts rows and not directories:
    `Checking updates… 2/7` means two rows have an answer, five are still out.
    `applyCheck` closes a directory once, at the end, and answers whatever the
    stream did not name as `current`.
  - An answer can arrive before the directory it belongs to has listed its
    skills. `checkRef.answers` keeps the verdict per scope, `mergeScope` replays
    it when the rows land (so a fast check means rows appear already settled
    instead of spinning for a frame), and `withRefresh` keeps `check` and prunes
    only the answers whose rows are gone (`pruneUpdates`) rather than dropping a
    sweep that is still in the air. The closing notice counts what upstream
    named, not what is on screen, for the same reason.
  - A sweep clears the answers it is about to ask again (`clearCheck`), so `c`
    puts the spinners back instead of leaving last run's arrows up while the
    question is already in the air. Every write to `updates` goes through
    `setModel`, deriving from `current.updates`: four scopes finish at once, and
    a closure variable lost one scope's answers to the other's.
  - Scopes run four at a time (`mapPool`). They are independent, and sequential
    `npx skills check` calls were the whole cost: the same sweep went from 142s
    to 82s, first arrows unchanged at ~12s.
  - A checkable row with no answer yet shows it in two places: `checking…` in
    the detail pane, and a spinner in the list's update gutter. Both read the
    same predicate (`checkPending`), so the list and the detail pane can never
    disagree about which rows the sweep still owes an answer. The gutter keeps
    one meaning per state: `↑` when there is an answer, a spinner while there
    is none, blank once the answer is "current". A row with no source shows
    neither, because no check will ever answer it.
  - The spinner ticks only while such a row exists (`useSpinner(active)`), so an
    idle list repaints nothing: a measured post-check second produced 0 bytes of
    output.

- **E5 (settled).** The cursor row is LiG's highlight pair, one per background:
  `#272622` on `#f4f2ec` for dark, `#e4e2dc` on `#2f2e2a` for light. That is the
  pair fzf is actually configured with here (`bg+` / `fg+` in the LiG `.fzfrc`)
  and the same pair Ghostty calls `selection-background`, so the active row and
  fzf's current line are the same colour. It is hex, not an ANSI name, because
  LiG keeps the highlight outside the 16- and 256-colour palettes: fzf's built-in
  256 themes (236 on 254 dark, 251 on 237 light) are not what this terminal
  shows, which is what made the first attempt look wrong in light mode.
  The row's ink is `fg+` and bold: fzf boldifies `fg+` (`--bold` defaults
  to true, `InitTheme`'s `boldify`), so a band whose text is not bold reads
  as a different weight next to fzf's.
  A section header keeps LiG's green ink, because a header is a label, not a
  row: it says which scope or directory the rows below belong to. What it takes
  from the cursor row is the weight (bold only while the cursor sits on it) and
  the left bar, which switches from green to `fg+` so the cursor is one ink
  everywhere.
  The row's left bar is `fg+` as well, because fzf paints `pointer` in the same
  ink; the colour that used to be green on the cursor row now only appears where
  LiG means it (prompt, section header).
  The dim left bar is one step quieter than the band, LiG's border colour:
  `#2f2e2a` dark, `#cccac5` light.
  `src/termbg.ts` reads `LIG_VARIANT` first (a multiplexer answers OSC 11 for its
  own chrome, not for the panes), then asks the terminal with an OSC 11 query
  (200 ms, then give up), falls back to `COLORFGBG`, then to the macOS
  appearance, and then to dark.
  `SKILLY_THEME=light|dark` overrides the whole chain for terminals that stay
  silent or answer wrong.
  - Detection runs in `cli.tsx` before `./app.js` is imported: `theme.ts` picks
    its palette at module load, so the app module must load after the answer
    exists. It writes the answer into `process.env.SKILLY_THEME`, which is also
    what makes the palette survive a dev reload.
  - The query restores cooked mode but never pauses stdin. Ink reads a paused
    stdin as closed input and exits the app, so pausing after the query looked
    like skilly quitting on its own.

- **E6 (settled).** The list is the first screen, including the first run. There
  is no scan screen and no `loading` phase: the app mounts on `browse` with an
  empty list and fills in one directory at a time. `refreshAll` hands each
  scope's rows to `onScope` as the task finishes (three at a time), so the
  global rows and their arrows appear while the project scopes are still out.
  Progress lives in the footer, `⠋ Listing skills 3/12 · ~/code/x`, using the
  same spinner as the update gutter, and the empty list says `⠋ Scanning…`
  rather than `No skills`, so "nothing found yet" never reads as "nothing
  found". The footer line replaces the key hints only while the sweep runs, so
  the list is never covered and never loses its place. The check starts from
  `onProjects`, so it runs beside the listing rather than after it. `withRefresh`
  still commits the final state once at the end: rows, projects, notes, log,
  and `scan: null`.

- **E7 (settled).** Grey answers the one question git cannot: a row with no
  install path. `skills list --json` reports `tracked`, `untracked`, `modified`,
  or `missing` (`statusOf` in the CLI), all of them known, so the old
  `status === 'unknown'` branch never fired, and `workspace === 'unknown'` (a
  path outside every repo, or a failed git call) was the wrong question.
  - A `missing` row has `path: null`, so `classifyPath` never sees it and there
    is no `gitCode` to read. `removedSkills` closes that gap off the `D` records
    `readProjectGit` already collects: a name found there was committed and then
    deleted, so the row is red; a name absent from it was declared and never
    landed, so it is grey.
  - Ignore is not grey. Across five projects here, 90 of 113 rows are
    `workspace=ignored`, and .gitignore on `.agents/skills` is the expected
    state, so colouring it would make grey the default ink and drown the rows
    that do need work.
  - The row-end git mark is gone. Once colour carries the letters, a second
    channel printing the same code was the same fact twice.

## F. Notes

- **F1 (settled).** A hook may block, never mutate.
- **F2 (dropped).** The stray `~` directory no longer exists in the repo root.
