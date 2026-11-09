import { registerHooks } from 'node:module';

/**
 * Makes every module under this directory resolve with `?gen=<SKILLY_DEV_GEN>`,
 * so changing the generation imports the whole graph again without a restart.
 * React, Ink and their dependencies live in node_modules and stay single.
 */
export function installDevReload(): void {
  const here = new URL('./', import.meta.url).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      const generation = process.env.SKILLY_DEV_GEN;
      if (!generation || !result.url.startsWith(here) || result.url.includes('?gen=')) return result;
      return { ...result, url: `${result.url}?gen=${generation}` };
    },
  });
}
