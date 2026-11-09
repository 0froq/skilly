import { defineCollection, defineContentConfig, z } from '@nuxt/content'

export default defineContentConfig({
  collections: {
    // Numeric prefixes (`1.keys.md`) order the sidebar and drop from the path.
    docs: defineCollection({
      type: 'page',
      source: 'docs/**/*.md',
      schema: z.object({
        kicker: z.string().optional(),
        summary: z.string().optional(),
      }),
    }),
  },
})
