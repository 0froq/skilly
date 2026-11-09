<script setup lang="ts">
import { REPO_URL, SITE_NAME } from '~/utils/site'

useHead({
  titleTemplate: (title) => (title && title !== SITE_NAME ? `${title} · ${SITE_NAME}` : SITE_NAME),
})
</script>

<template>
  <header class="site-head">
    <div class="wrap">
      <NuxtLink class="wordmark" to="/">skilly<span>.</span></NuxtLink>
      <nav class="site-nav">
        <NuxtLink to="/docs/install">docs</NuxtLink>
        <NuxtLink to="/docs/states">states</NuxtLink>
        <NuxtLink to="/docs/keys">keys</NuxtLink>
        <a :href="REPO_URL">github</a>
      </nav>
    </div>
  </header>

  <main>
    <NuxtPage />
  </main>

  <footer class="site-foot wrap">
    <span>skilly is a terminal UI over <code>npx skills</code>. It installs nothing itself.</span>
    <a :href="REPO_URL">source</a>
    <span>MIT</span>
  </footer>
</template>
