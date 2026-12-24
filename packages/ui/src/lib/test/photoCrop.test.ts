import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  MAX_CROP_ZOOM,
  cropSquare,
  initialCrop,
  panCrop,
  zoomCrop,
} from '../photoCrop.ts';

const PORTRAIT = { width: 3000, height: 4000 };

describe('photoCrop', () => {
  it('starts on the largest centred square', () => {
    assert.deepEqual(cropSquare(PORTRAIT, initialCrop(PORTRAIT)), {
      left: 0,
      top: 500,
      side: 3000,
    });
  });

  it('shows more of the top when the photo is dragged down', () => {
    const crop = panCrop(PORTRAIT, initialCrop(PORTRAIT), 0, 0.1);
    assert.equal(cropSquare(PORTRAIT, crop).top, 200);
  });

  it('stops at the edge of the photo', () => {
    const crop = panCrop(PORTRAIT, initialCrop(PORTRAIT), 5, 5);
    assert.deepEqual(cropSquare(PORTRAIT, crop), {
      left: 0,
      top: 0,
      side: 3000,
    });
  });

  it('keeps the point between the fingers still while zooming', () => {
    const before = cropSquare(PORTRAIT, initialCrop(PORTRAIT));
    const after = cropSquare(
      PORTRAIT,
      zoomCrop(PORTRAIT, initialCrop(PORTRAIT), 2, 0.25, -0.25),
    );
    assert.equal(after.side, 1500);
    assert.equal(
      after.left + 0.75 * after.side,
      before.left + 0.75 * before.side,
    );
    assert.equal(
      after.top + 0.25 * after.side,
      before.top + 0.25 * before.side,
    );
  });

  it('stays inside the photo when zooming back out in a corner', () => {
    const corner = panCrop(
      PORTRAIT,
      zoomCrop(PORTRAIT, initialCrop(PORTRAIT), 4),
      9,
      9,
    );
    assert.deepEqual(cropSquare(PORTRAIT, zoomCrop(PORTRAIT, corner, 1)), {
      left: 0,
      top: 0,
      side: 3000,
    });
  });

  it('limits the zoom', () => {
    assert.equal(
      zoomCrop(PORTRAIT, initialCrop(PORTRAIT), 100).zoom,
      MAX_CROP_ZOOM,
    );
  });
});
