import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { SERVER_ONLY_PAGES, withoutSignInParam } from '../loginProxy.ts';

const isServerOnly = (page: string) =>
  SERVER_ONLY_PAGES.some((pattern) => pattern.test(page));

describe('SERVER_ONLY_PAGES', () => {
  it('lets a sign-in load reach the login proxy', () => {
    assert.equal(isServerOnly('/devices/2?tab=battery&sign-in=1'), true);
  });

  it('lets Cloudflare Access finish a sign-in', () => {
    assert.equal(isServerOnly('/cdn-cgi/access/authorized?nonce=a'), true);
  });

  it('leaves ordinary pages to the cached app', () => {
    assert.equal(isServerOnly('/devices/2?tab=battery'), false);
  });
});

describe('withoutSignInParam', () => {
  it('drops only the marker', () => {
    assert.equal(
      withoutSignInParam(
        'https://pets.test/devices/2?tab=battery&sign-in=1#top',
      ),
      'https://pets.test/devices/2?tab=battery#top',
    );
  });
});
