<script setup lang="ts">
import { REPO_URL } from '~/utils/site'

useHead({ title: 'skilly' })
</script>

<template>
  <div class="wrap page">
    <p class="kicker">terminal ui · skills for ai agents</p>
    <h1 class="display">Every skill your agents<br />installed, on one screen.</h1>
    <p class="lede">
      skilly lists what <code>npx skills</code> put on disk, tells you which installs are broken or
      behind their upstream, and runs the commands for you. It never installs anything itself.
    </p>

    <div class="snippet"><em>$</em> npx skilly</div>

    <figure class="term">
      <div class="term-head">
        <span class="dot" /><span class="dot" /><span class="dot" />
        <span style="margin-left: 8px">skilly — 30 skills, 1 project</span>
      </div>
      <div class="term-body">
        <div class="tr tr--header tr--active">
          <span class="bar bar--focus">▌</span><span>~/.claude/skills</span><span class="c-dim"> (global)</span>
        </div>
        <div class="tr tr--active">
          <span class="bar bar--focus">▌</span><span class="glyph">L</span><span class="name">writing-plans</span>
        </div>
        <div class="tr"><span class="bar bar--section">▌</span><span class="glyph">L</span><span class="name">brainstorming</span></div>
        <div class="tr"><span class="bar bar--section">▌</span><span class="glyph c-red">L</span><span class="name c-red">code-review</span></div>
        <div class="tr"><span class="bar bar--section">▌</span><span class="glyph">P</span><span class="name">x18n ↑</span></div>
        <div class="tr"><span class="bar"> </span><span class="glyph c-yellow">L</span><span class="name c-yellow">taze</span></div>
        <div class="tr"><span class="bar"> </span><span class="glyph"> </span><span class="name c-gray">local-experiment</span></div>
        <div class="tr"><span class="bar"> </span><span class="glyph">L</span><span class="name">release-notes</span></div>
      </div>
      <div class="term-foot">
        <span>j/k move</span><span>space mark</span><span>c check</span><span>u update</span
        ><span>d remove</span><span>? help</span>
      </div>
    </figure>

    <ul class="legend">
      <li><span class="swatch c-green">▌</span>left bar: the cursor</li>
      <li><span class="swatch c-dim">▌</span>left bar, dim: marked, or inside the current directory</li>
      <li><span class="swatch">P</span>declared by a package.json</li>
      <li><span class="swatch">L</span>declared by a lock file</li>
      <li><span class="swatch">↑</span>upstream has a newer version</li>
      <li><span class="swatch c-red">■</span>red: declared but not installed</li>
      <li><span class="swatch c-yellow">■</span>yellow: modified in git</li>
      <li><span class="swatch c-gray">■</span>gray: git could not tell</li>
    </ul>

    <hr class="rule" />

    <section style="margin-top: var(--section)">
      <p class="section-title">what it does</p>
      <div class="cols">
        <div>
          <h3>Lists what is actually there</h3>
          <p>
            Global and per-project installs, both declaration sources, the link layout, which agents
            point at the same directory, and the git state of every path.
          </p>
        </div>
        <div>
          <h3>Checks against upstream</h3>
          <p>
            One key compares installed copies with their source. Rows that are behind get an <code>↑</code>,
            and the detail pane says what a check would do before you run it.
          </p>
        </div>
        <div>
          <h3>Runs the command you would</h3>
          <p>
            Every mutation is an <code>npx skills</code> call with the arguments spelled out. skilly shows
            the command first.
          </p>
        </div>
      </div>
    </section>

    <section style="margin-top: var(--section)">
      <p class="section-title">where it stops</p>
      <div class="cols">
        <div>
          <h3>No installer of its own</h3>
          <p>
            Adding goes through <code>npx skills add</code>, defaulting to a symlink. skilly does not
            copy files or invent a layout.
          </p>
        </div>
        <div>
          <h3>No lock edits</h3>
          <p>
            A lock file that git already tracks is read-only here. skilly refuses the update and says
            why instead of rewriting the file behind your commit.
          </p>
        </div>
        <div>
          <h3>No hidden state</h3>
          <p>
            Nothing but your config file is written. Marks, checks and the cursor live in memory for
            the session.
          </p>
        </div>
      </div>
    </section>

    <hr class="rule" />

    <section style="margin-top: var(--section)">
      <p class="section-title">read next</p>
      <div class="cols">
        <div>
          <h3><NuxtLink to="/docs/states">states</NuxtLink></h3>
          <p>Every dimension a row can carry, and which slot shows it.</p>
        </div>
        <div>
          <h3><NuxtLink to="/docs/keys">keys</NuxtLink></h3>
          <p>The full keymap, including what each key refuses to do.</p>
        </div>
        <div>
          <h3><NuxtLink to="/docs/design">design</NuxtLink></h3>
          <p>The rules behind the layout, phrased as answers to open questions.</p>
        </div>
      </div>
      <p style="margin-top: 24px"><a :href="REPO_URL">github.com/0froq/skilly</a></p>
    </section>
  </div>
</template>
