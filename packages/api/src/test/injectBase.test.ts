import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { injectBase } from '../app.ts';

const INDEX_HTML = '<head><base href="/" /></head><body></body>';

describe('injectBase', () => {
  it('points the page at an ingress path', () => {
    const html = injectBase(INDEX_HTML, '/api/hassio_ingress/abc');
    assert.match(html, /<base href="\/api\/hassio_ingress\/abc\/">/);
    assert.match(html, /window\.baseUrl = "\/api\/hassio_ingress\/abc\/";/);
  });

  it('keeps a prefix header from opening a script of its own', () => {
    const html = injectBase(INDEX_HTML, '/x</script><script>alert(1)</script>');
    assert.equal(html.match(/<script>/g)?.length, 1);
  });
});
