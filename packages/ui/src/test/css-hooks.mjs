/**
 * Preloaded before `register.ts`: CSS imports load as empty modules so
 * component side-effect CSS imports work under node:test.
 */
import { registerHooks } from 'node:module';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css') || url.includes('.css?')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export default {};\n',
      };
    }
    return nextLoad(url, context);
  },
});
