<script setup lang="ts">
useHead({ title: 'states' })

const slots = [
  ['cursor', 'exactly one row', 'left bar, terminal green'],
  ['marked', 'on or off', 'left bar, dim'],
  ['section', 'row sits in the open directory', 'left bar, dim'],
  ['update', 'current / outdated / not checked / checking', '↑ in the left gutter, yellow when the update asks first, a spinner until the check answers'],
  ['health', 'not installed / dirty / unknown / fine', 'name colour'],
  ['git', '?? / !! / A / M / MM / D / clean', 'a two-cell mark at the row end when a tracked path drifted, plus a detail line'],
  ['agents', 'which agents link here', 'detail pane'],
  ['lock', 'committed / modified / untracked / ignored / global', 'section header mark, plus a detail line'],
  ['lock in git', 'committed or not, clean or not', 'header mark glyph + colour; a committed lock makes an update ask first'],
] as const
</script>

<template>
  <div class="wrap docs">
    <DocsNav />
    <article class="prose">
      <p class="kicker">dimensions</p>
      <h2 style="margin-top: 0">A row carries eight facts. It has four slots.</h2>
      <p class="lede">
        The list is dense on purpose, so the question is never "what else can I show" but "which slot
        shows what". Below is the current assignment, then the reasoning that keeps it from turning
        into noise.
      </p>

      <table>
        <thead>
          <tr><th>dimension</th><th>values</th><th>slot</th></tr>
        </thead>
        <tbody>
          <tr v-for="[dimension, values, slot] in slots" :key="dimension">
            <td><code>{{ dimension }}</code></td>
            <td>{{ values }}</td>
            <td>{{ slot }}</td>
          </tr>
        </tbody>
      </table>

      <h3>The slots, drawn</h3>
      <figure class="term" style="margin-top: 18px">
        <div class="term-body">
          <div class="tr tr--header tr--active">
            <span class="bar bar--focus">▌</span><span>~/.claude/skills 🔒</span><span class="c-dim"> (global)</span><span class="git">   </span>
          </div>
          <div class="tr tr--active">
            <span class="bar bar--focus">▌</span><span class="gutter">    </span><span class="name">writing-plans</span><span class="git">   </span>
          </div>
          <div class="tr"><span class="bar bar--section">▌</span><span class="gutter">    </span><span class="name">brainstorming</span><span class="git">   </span></div>
          <div class="tr"><span class="bar"> </span><span class="gutter">   ↑</span><span class="name">outdated-copy</span><span class="git">   </span></div>
          <div class="tr"><span class="bar"> </span><span class="gutter">   ⠋</span><span class="name">still-checking</span><span class="git">   </span></div>
          <div class="tr"><span class="bar"> </span><span class="gutter">    </span><span class="name">plain install</span><span class="git">   </span></div>
          <div class="tr"><span class="bar"> </span><span class="gutter">    </span><span class="name c-red">declared-not-installed</span><span class="git">   </span></div>
          <div class="tr"><span class="bar"> </span><span class="gutter">    </span><span class="name c-yellow">modified-in-git</span><span class="git"> M</span></div>
          <div class="tr"><span class="bar"> </span><span class="gutter">    </span><span class="name c-gray">git-said-nothing</span><span class="git">   </span></div>
          <div class="tr"><span class="bar"> </span><span class="gutter">    </span><span class="name c-dim">marked, cursor elsewhere</span><span class="git">   </span></div>
        </div>
      </figure>

      <h3>One slot, one meaning</h3>
      <p>
        Colour is the scarcest slot: there are only a handful of terminal colours that stay readable on
        both light and dark themes, and each one is a strong signal. So colour answers exactly one
        question: <em>is this row broken?</em> Red means declared but not installed: the lock names it,
        or a dependency ships it, and nothing is on disk. Yellow means git sees local edits. Gray means
        upstream sent a status word skilly does not know, which <code>skills</code> 1.7.x never does, so
        no row is grey today. A healthy row gets no colour, which is what makes the broken ones
        findable in a list of thirty.
      </p>
      <p>
        One field is called <code>status</code> and another <code>workspace</code>, and both say
        <code>tracked</code>. Only the second is about git. <code>status</code> is upstream's word for
        the lock entry: <code>tracked</code> means <code>skills-lock.json</code> lists the skill,
        <code>untracked</code> that it does not, <code>missing</code> that it lists a skill with
        nothing on disk. <code>workspace</code> is skilly's own reading of the working tree:
        <code>tracked</code>, <code>dirty</code>, <code>visible</code>, <code>ignored</code>,
        <code>unknown</code>. A row can be <code>status=tracked</code> and
        <code>workspace=ignored</code> at the same time: the lock knows the skill, git ignores its
        directory.
      </p>
      <p>
        Everything else that used to be colour moved to the detail pane: agent links, lock
        state, and what declares the skill at all (<code>package.json</code>, or the lock alone), one
        line per fact. Git class is the one exception: a path git already tracks and now sees drift
        prints its porcelain code in the two cell slot at the row end, while <code>??</code> and
        <code>!!</code> stay silent, because an install path that was never committed is the
        expected state. A package skill that is installed is a
        symlink and a lock-only skill is a copied directory, so a <code>layout</code> line would repeat
        what the pane already implies, and it does not exist.
      </p>
      <p>
        A red row can come from two places. The lock file lists a name that no longer has an install, or
        a dependency ships a skill under <code>skills/</code> that was never linked into an agent
        directory. Both read as the same problem, because the fix is the same: install what is
        declared. Both scans start at the project root. A monorepo whose skills live in a workspace
        package's dependencies is only covered when <code>skills-npm.config.ts</code> says
        <code>recursive: true</code>, which is the same flag the CLI gets as <code>-r</code>.
      </p>

      <h3>The open question</h3>
      <p>Three arrangements are on the table. Only one of them can use colour.</p>
      <ul>
        <li>
          <strong>A — colour is health.</strong> Broken installs stand out. An outdated copy is a footnote,
          not a problem, so it gets a mark (<code>↑</code>), not a colour.
        </li>
        <li>
          <strong>B — colour is git.</strong> Green for tracked, yellow for dirty, gray for ignored. A row
          then tells you what happens to your working tree, and health has to fall back to a mark.
        </li>
        <li>
          <strong>C — colour is update state.</strong> Cyan for behind upstream. But most rows are current,
          so the colour carries no information for the majority, and a missing directory needs a mark
          instead.
        </li>
      </ul>
      <p>
        A wins while the list is a triage screen: you open it to find what is wrong, not to admire what
        is fine. B becomes right if skilly starts refusing work because of git state. C only makes sense
        if checking upstream becomes the main thing you do here. It runs once on entry anyway, in the
        background, so the arrows are already there.
      </p>
    </article>
  </div>
</template>
