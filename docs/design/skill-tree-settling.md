# Skill idea: settling design decisions as a tree

A brief for whoever builds this skill. Written after a real session that
settled 46 open design questions in this repo, so the shape below is measured,
not imagined.

## What it is

A workflow for taking a pile of half-formed design questions and driving them
to zero without losing the dependency order between them. The questions and
their answers form a tree (strictly a DAG) that can be rendered and checked by
a machine.

Working name candidates, in order of preference:

- `whittle` — cut uncertainty away until one usable shape is left. Verb, short,
  same register as `caveman` and `grilling`.
- `taproot` — the shape it grows. Noun.
- `zeroing` — the goal state, open count to 0.
- `sieve` — repeated filtering. Accurate but quiet.

## What the session actually did

Three phases, and the direction alternates in a way that matters.

1. **Evidence bottom-up.** Before any question was written, the real state of
   four repositories was measured: lock tracked or not, working-tree drift,
   per-skill declaration tallies (`package=10 lock=70 none=0`), layout
   distribution, real symlink shapes. The question list was squeezed out of
   disk facts. No question arrived from theory.
2. **Decisions top-down.** The questions were grouped by layer, then settled in
   dependency order: data model first, presentation second, operations third,
   write boundaries last. Each item was written into a doc with an explicit
   status (`open` / `settled` / `dropped`) and the item ids were referenced from
   later items (`settled by A1`, `superseded by G16`, `narrowed by G14`).
3. **Implementation in the same dependency order.** Three serial slices: data
   model, then UI, then CLI. Each slice was given a forbidden-file list so it
   could not reach into the next slice's layer. One writer in the worktree at a
   time.

The direction is the whole trick. Evidence grows upward, decisions and code fall
downward along the dependency order. If decisions are made before the evidence
exists they are guesses. If code is written before the decisions are ordered it
gets rewritten.

## The tree

Every settled item is a node. Four edge types carry everything that today is
buried in prose:

- `blocks` — the child cannot be settled until the parent is settled.
- `supersedes` — the child is now dead, the parent replaced it.
- `narrows` — the parent still holds, with a smaller scope.
- `needs` — the parent must hold for the child's reasoning to be valid.

Example from this repo:

```
A1  declaredBy replaces layer
├─ narrows    A2   repo rows stay visible, but are removable with a warning
├─ settles    A3   the mixed local bucket disappears
├─ narrows    A5   LayoutKind collapses to three values
│  └─ blocks  B2   field shape
└─ blocks    E2   row glyph and section lock mark
               └─ blocks  views.ts declaredGlyph
```

```
G12 consistency plan, one entry point
├─ needs     G2   one agent-entry shape
├─ narrows   G8   restore only, never create links
├─ drops     G15  gaps belong to coverage, not consistency
└─ blocks    G17  a conflict must show a diff
```

## Rules a machine can check

The point is not the picture. These three checks are:

1. Every `to` target exists.
2. A settled node may never hang under an open parent. That is the rule that
   forbids deciding a lower layer while an upper one is still open.
3. A node becomes solvable only when every `blocks` parent is settled. That gives
   the topological order for free, instead of a human reading 46 lines and
   holding the graph in their head.

Add one invariant: every settle must write an edge. The tree is a by-product of
the work, never extra work. Edges appended by hand later will rot, so the check
has to run after each settle.

## Visualization

Default to showing only open branches, expanded one level. 46 nodes fully
expanded is unreadable in a terminal. Collapse settled subtrees to a count.

```
A1  declaredBy replaces layer            settled
├─ A2  repo rows stay visible           settled  (narrowed)
├─ A5  LayoutKind to three values       settled  (narrowed)
└─ E2  row glyph and section lock mark  settled
   └─ B2  field shape                   open     2 of 3 parents settled
```

`skilly`'s `src/tree.ts` already draws character trees and is a reasonable shape
to copy.

## Implementation size

Small. A parser for a one-line `↑ narrows A5` convention, a validator, and an
ASCII renderer. Pure text, no dependencies. The real cost is the discipline, not
the code.

## Open for the skill creator

- Whether the doc is Markdown with an edge convention or YAML frontmatter per
  item. Markdown keeps it readable to a human who opens the file, which is the
  point.
- How the workflow hand off from settled items to implementation slices. This
  session used serial writers with forbidden-file lists plus a parent that ruled
  on four boundary conflicts the workers raised. That part is not tree shaped
  and probably belongs in the skill as a separate section.
- Review fan-out is not part of the tree either. Three parallel reviewers, one
  angle each, none allowed to edit. Worth its own section.
