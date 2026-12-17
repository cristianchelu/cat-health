/**
 * Module hooks every API and UI test process preloads.
 *
 * date-fns ships a 200 KB package.json with an `exports` entry per function,
 * and Node 22 parses all of it again for each of the ~300 files its barrel
 * imports, only to learn the file is ESM. That is a second of every test
 * process that loads date-fns, so its relative imports resolve here instead.
 */
import { registerHooks } from 'node:module';

const DATE_FNS = '/node_modules/date-fns/';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.includes(DATE_FNS) &&
      specifier.startsWith('.') &&
      specifier.endsWith('.js')
    ) {
      return {
        url: new URL(specifier, context.parentURL).href,
        format: 'module',
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
