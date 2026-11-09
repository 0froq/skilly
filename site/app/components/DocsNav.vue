<script setup lang="ts">
const pages = [
  { to: '/docs/install', label: 'install' },
  { to: '/docs/states', label: 'states' },
  { to: '/docs/keys', label: 'keys' },
  { to: '/docs/design', label: 'design' },
]
</script>

<template>
  <nav class="docs-nav">
    <ul>
      <li v-for="page in pages" :key="page.to">
        <NuxtLink :to="page.to">{{ page.label }}</NuxtLink>
      </li>
    </ul>
  </nav>
</template>
