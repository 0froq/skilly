import { defineConfig } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'skilly',
    compatibilityDate: '2026-11-08',
    observability: {
      enabled: true,
    },
    assets: {
      htmlHandling: 'drop-trailing-slash',
      notFoundHandling: '404-page',
    },
  },
})
