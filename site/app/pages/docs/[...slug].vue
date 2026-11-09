<script setup lang="ts">
const route = useRoute()

const { data: page } = await useAsyncData(`doc:${route.path}`, () =>
  queryCollection('docs').path(route.path).first(),
)

if (!page.value) {
  throw createError({ statusCode: 404, statusMessage: 'No such page', fatal: true })
}

useHead({ title: () => page.value?.title })
</script>

<template>
  <div class="wrap docs">
    <DocsNav />
    <article class="prose">
      <ContentRenderer v-if="page" :value="page" />
    </article>
  </div>
</template>
