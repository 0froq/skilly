import { fileURLToPath } from 'node:url'
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from './app/utils/site'

export default defineNuxtConfig({
  compatibilityDate: '2026-11-08',

  modules: ['@nuxt/content'],

  css: [
    '@fontsource-variable/geist/index.css',
    '@fontsource-variable/geist-mono/index.css',
    '@fontsource/instrument-serif/index.css',
    '~/assets/css/site.css',
  ],

  devtools: { enabled: true },

  content: {
    build: { markdown: { toc: { depth: 3, searchDepth: 3 } } },
  },

  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      title: SITE_NAME,
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: SITE_DESCRIPTION },
        { property: 'og:site_name', content: SITE_NAME },
        { property: 'og:description', content: SITE_DESCRIPTION },
      ],
      link: [{ rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' }],
    },
  },

  nitro: {
    preset: 'static',
    output: { publicDir: fileURLToPath(new URL('../dist', import.meta.url)) },
    prerender: { crawlLinks: true, routes: ['/'] },
  },

  runtimeConfig: {
    public: { siteUrl: SITE_URL },
  },

  typescript: { strict: true },
})
